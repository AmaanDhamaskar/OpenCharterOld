// SPDX-License-Identifier: AGPL-3.0-or-later

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.logging.Handler;
import java.util.logging.Level;
import java.util.logging.LogRecord;
import java.util.logging.Logger;
import java.util.regex.Pattern;

import org.apache.commons.logging.LogFactory;
import org.apache.commons.logging.impl.Jdk14Logger;
import org.apache.commons.logging.impl.LogFactoryImpl;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSDocument;
import org.apache.pdfbox.cos.COSInteger;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.cos.COSString;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.pdfparser.PDFParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;

final class PdfBoxSealCoverage {
    private static final int MAX_PDF_BYTES = 24 * 1024 * 1024;
    private static final int RESERVATION_BYTES = 32 * 1024;
    private static final int TOKEN_BYTES = 2 * RESERVATION_BYTES + 2;
    private static final int MAX_OBJECT_NUMBER = 16_383;
    private static final int SHA256_BYTES = 32;
    private static final int REJECTED = 2;
    private static final Pattern HEADER = Pattern.compile("%PDF-1\\.[4-7][\\r\\n]");
    private static final Pattern FOOTER = Pattern.compile(
            "(?:^|[\\r\\n])startxref(?:\\r\\n|[\\r\\n])([1-9][0-9]{0,7})"
            + "(?:\\r\\n|[\\r\\n])%%EOF(?:\\r\\n|[\\r\\n])?\\z");
    private static final Set<COSName> TRAILER_KEYS =
            Set.of(COSName.SIZE, COSName.ROOT, COSName.INFO, COSName.ID);

    private record Span(int start, int end) {}

    private record Expected(
            boolean filled, int length, int catalog, int field, int signature,
            Span signatureSpan, Span reservation, int[] range,
            byte[] coveredHash, byte[] tokenHash, byte[] fileHash) {

        static Expected read(DataInputStream input) throws IOException {
            require(input.readInt() == 0x4f504331); // OPC1
            int kind = input.readUnsignedByte();
            int length = input.readInt();
            require((kind == 0 || kind == 1) && length > TOKEN_BYTES && length <= MAX_PDF_BYTES);
            int catalog = input.readInt();
            int field = input.readInt();
            int signature = input.readInt();
            for (int number : new int[] {catalog, field, signature}) {
                require(number > 0 && number <= MAX_OBJECT_NUMBER);
            }
            var signatureSpan = new Span(input.readInt(), input.readInt());
            var reservation = new Span(input.readInt(), input.readInt());
            require(signatureSpan.start() > 0 && signatureSpan.end() <= length
                    && signatureSpan.start() < reservation.start()
                    && reservation.start() < reservation.end()
                    && reservation.end() - reservation.start() == TOKEN_BYTES
                    && reservation.end() < signatureSpan.end());
            var range = new int[] {input.readInt(), input.readInt(), input.readInt(), input.readInt()};
            require(Arrays.equals(range, new int[] {
                0, reservation.start(), reservation.end(), length - reservation.end()
            }));
            return new Expected(kind == 1, length, catalog, field, signature, signatureSpan,
                    reservation, range, readHash(input), readHash(input), readHash(input));
        }

        private static byte[] readHash(DataInputStream input) throws IOException {
            var hash = new byte[SHA256_BYTES];
            input.readFully(hash);
            return hash;
        }
    }

    private static final class ObservedParser extends PDFParser {
        private final Expected expected;
        private COSDictionary measuredSignature;
        private COSString measuredContents;

        ObservedParser(RandomAccessReadBuffer source, Expected expected) throws IOException {
            super(source);
            this.expected = expected;
        }

        @Override
        protected COSDictionary parseCOSDictionary(boolean direct) throws IOException {
            long start = source.getPosition();
            var dictionary = super.parseCOSDictionary(direct);
            if (start == expected.signatureSpan().start()
                    && source.getPosition() == expected.signatureSpan().end()) {
                measuredSignature = dictionary;
            }
            return dictionary;
        }

        @Override
        protected COSString parseCOSString() throws IOException {
            long start = source.getPosition();
            var string = super.parseCOSString();
            if (start == expected.reservation().start()
                    && source.getPosition() == expected.reservation().end()) {
                measuredContents = string;
            }
            return string;
        }

        @Override
        protected boolean resetTrailerResolver() {
            return false;
        }

        void requireSingleTrailer() throws IOException {
            require(xrefTrailerResolver.getTrailerCount() == 1);
        }
    }

    private static void require(boolean condition) throws IOException {
        if (!condition) {
            throw new IOException("PDF coverage rejected.");
        }
    }

    private static int classicXrefOffset(byte[] pdf) throws IOException {
        require(HEADER.matcher(new String(pdf, 0, 10, StandardCharsets.ISO_8859_1)).lookingAt());
        int tailStart = Math.max(0, pdf.length - 128);
        var footer = FOOTER.matcher(
                new String(pdf, tailStart, pdf.length - tailStart, StandardCharsets.ISO_8859_1));
        require(footer.find());
        int offset = Integer.parseInt(footer.group(1));
        require(offset < tailStart + footer.start(1) && offset < pdf.length - 5);
        require(lineEnd(pdf[offset - 1]) && pdf[offset] == 'x' && pdf[offset + 1] == 'r'
                && pdf[offset + 2] == 'e' && pdf[offset + 3] == 'f'
                && lineEnd(pdf[offset + 4]));
        return offset;
    }

    private static boolean lineEnd(byte value) {
        return value == '\r' || value == '\n';
    }

    private static void checkObjects(COSDocument cos, int xrefOffset) throws IOException {
        require(cos.getStartXref() == xrefOffset && !cos.isXRefStream() && !cos.hasHybridXRef());
        var trailer = cos.getTrailer();
        require(TRAILER_KEYS.containsAll(trailer.keySet()));
        var xref = cos.getXrefTable();
        require(!xref.isEmpty() && xref.size() <= MAX_OBJECT_NUMBER
                && trailer.getItem(COSName.SIZE) instanceof COSInteger size
                && size.isValid() && size.longValue() == xref.size() + 1L);
        for (var entry : xref.entrySet()) {
            var key = entry.getKey();
            require(key.getGeneration() == 0 && key.getNumber() > 0 && key.getNumber() <= xref.size()
                    && entry.getValue() > 0 && entry.getValue() < xrefOffset);
            // Surface warnings and I/O failures from lazy objects without decoding stream data.
            var resolved = cos.getObjectFromPool(key).getObject();
            require(resolved != null);
            if (resolved instanceof COSDictionary dictionary) {
                var type = dictionary.getItem(COSName.TYPE);
                require(!dictionary.containsKey(COSName.getPDFName("Linearized"))
                        && !COSName.OBJ_STM.equals(type) && !COSName.XREF.equals(type));
            }
        }
    }

    private static long objectNumber(COSBase value, COSDocument cos) throws IOException {
        require(value instanceof COSObject);
        var key = value.getKey();
        require(key != null && key.getGeneration() == 0 && cos.getXrefTable().containsKey(key));
        return key.getNumber();
    }

    private static COSBase resolve(COSBase value, COSDocument cos) throws IOException {
        if (value instanceof COSObject reference) {
            objectNumber(reference, cos);
            var resolved = reference.getObject();
            require(resolved != null && !(resolved instanceof COSObject)
                    && reference.getKey().equals(resolved.getKey()));
            return resolved;
        }
        return value;
    }

    private static COSDictionary dictionary(COSBase value) throws IOException {
        require(value instanceof COSDictionary && !(value instanceof COSStream));
        return (COSDictionary) value;
    }

    private static PDSignature resolveSignature(PDDocument pdf, Expected expected) throws IOException {
        var cos = pdf.getDocument();
        var root = cos.getTrailer().getItem(COSName.ROOT);
        require(objectNumber(root, cos) == expected.catalog());
        var catalog = dictionary(resolve(root, cos));
        var pdCatalog = pdf.getDocumentCatalog();
        require(pdCatalog.getCOSObject() == catalog && COSName.CATALOG.equals(catalog.getItem(COSName.TYPE))
                && !catalog.containsKey(COSName.PERMS));
        var form = dictionary(resolve(catalog.getItem(COSName.ACRO_FORM), cos));
        require(form != catalog && !form.containsKey(COSName.XFA));
        var pdForm = pdCatalog.getAcroForm(null);
        require(pdForm != null && pdForm.getCOSObject() == form);

        var fields = resolve(form.getItem(COSName.FIELDS), cos);
        require(fields instanceof COSArray && ((COSArray) fields).size() == 1);
        var fieldReference = ((COSArray) fields).get(0);
        require(objectNumber(fieldReference, cos) == expected.field());
        var field = dictionary(resolve(fieldReference, cos));
        var subtype = field.getItem(COSName.SUBTYPE);
        require(field != catalog && field != form && COSName.SIG.equals(field.getItem(COSName.FT))
                && (subtype == null || COSName.WIDGET.equals(subtype))
                && !field.containsKey(COSName.PARENT) && !field.containsKey(COSName.KIDS)
                && !field.containsKey(COSName.DV));

        var value = field.getItem(COSName.V);
        long signatureNumber = value instanceof COSObject ? objectNumber(value, cos) : expected.field();
        require(signatureNumber == expected.signature());
        var signature = dictionary(resolve(value, cos));
        require(signature != catalog && signature != form && signature != field
                && COSName.SIG.equals(signature.getItem(COSName.TYPE))
                && COSName.ADOBE_PPKLITE.equals(signature.getItem(COSName.FILTER))
                && PDSignature.SUBFILTER_ETSI_CADES_DETACHED.equals(signature.getItem(COSName.SUB_FILTER)));

        var signatureFields = pdf.getSignatureFields();
        require(signatureFields.size() == 1 && signatureFields.get(0).getCOSObject() == field);
        var signatures = pdf.getSignatureDictionaries();
        require(signatures.size() == 1 && signatures.get(0).getCOSObject() == signature);
        return signatures.get(0);
    }

    private static void checkRange(PDSignature signature, Expected expected) throws IOException {
        var value = signature.getCOSObject().getItem(COSName.BYTERANGE);
        require(value instanceof COSArray && ((COSArray) value).size() == 4);
        var array = (COSArray) value;
        for (int index = 0; index < 4; index++) {
            var item = array.get(index);
            // Check original COS integers as longs before PDFBox's narrower int API.
            require(item instanceof COSInteger integer && integer.isValid()
                    && integer.longValue() == expected.range()[index]);
        }
        require(Arrays.equals(signature.getByteRange(), expected.range()));
    }

    private static int hexDigit(byte digit) throws IOException {
        if (digit >= '0' && digit <= '9') {
            return digit - '0';
        }
        require(digit >= 'A' && digit <= 'F');
        return digit - 'A' + 10;
    }

    private static void checkContents(PDSignature signature, byte[] pdf, Expected expected)
            throws IOException {
        var token = expected.reservation();
        var parsed = signature.getContents();
        require(pdf[token.start()] == '<' && pdf[token.end() - 1] == '>'
                && parsed.length == RESERVATION_BYTES);
        boolean filled = false;
        for (int index = 0; index < RESERVATION_BYTES; index++) {
            int start = token.start() + 1 + 2 * index;
            int decoded = 16 * hexDigit(pdf[start]) + hexDigit(pdf[start + 1]);
            require(decoded == Byte.toUnsignedInt(parsed[index]));
            filled |= decoded != 0;
        }
        require(filled == expected.filled());
    }

    private static void checkDigests(byte[] pdf, Expected expected) throws NoSuchAlgorithmException, IOException {
        var hash = MessageDigest.getInstance("SHA-256");
        require(MessageDigest.isEqual(expected.fileHash(), hash.digest(pdf)));
        var token = expected.reservation();
        hash.update(pdf, token.start(), token.end() - token.start());
        require(MessageDigest.isEqual(expected.tokenHash(), hash.digest()));
        var range = expected.range();
        hash.update(pdf, range[0], range[1]);
        hash.update(pdf, range[2], range[3]);
        require(MessageDigest.isEqual(expected.coveredHash(), hash.digest()));
    }

    private static AtomicBoolean recordWarnings() throws IOException {
        System.setProperty(LogFactory.FACTORY_PROPERTY, LogFactoryImpl.class.getName());
        System.setProperty(LogFactoryImpl.LOG_PROPERTY, Jdk14Logger.class.getName());
        require(LogFactory.getLog(PdfBoxSealCoverage.class).getClass() == Jdk14Logger.class);
        var warning = new AtomicBoolean();
        var root = Logger.getLogger("");
        root.setLevel(Level.WARNING);
        for (var handler : root.getHandlers()) {
            root.removeHandler(handler);
            handler.close();
        }
        root.addHandler(new Handler() {
            @Override
            public void publish(LogRecord record) {
                if (record.getLevel().intValue() >= Level.WARNING.intValue()) {
                    warning.set(true);
                }
            }

            @Override
            public void flush() {}

            @Override
            public void close() {}
        });
        return warning;
    }

    private static void verify(byte[] bytes, Expected expected) throws IOException, NoSuchAlgorithmException {
        int xrefOffset = classicXrefOffset(bytes);
        var warning = recordWarnings();
        try (var source = new RandomAccessReadBuffer(bytes)) {
            var parser = new ObservedParser(source, expected);
            try (var pdf = parser.parse(false)) {
                parser.requireSingleTrailer();
                require(!pdf.isEncrypted() && !warning.get());
                checkObjects(pdf.getDocument(), xrefOffset);
                var signature = resolveSignature(pdf, expected);
                require(signature.getCOSObject() == parser.measuredSignature
                        && parser.measuredContents != null
                        && signature.getCOSObject().getItem(COSName.CONTENTS) == parser.measuredContents);
                checkRange(signature, expected);
                checkContents(signature, bytes, expected);
                checkDigests(bytes, expected);
            }
        }
        require(!warning.get());
    }

    public static void main(String[] args) {
        try (var input = new DataInputStream(new BufferedInputStream(System.in))) {
            require(args.length == 0);
            var expected = Expected.read(input);
            var pdf = new byte[expected.length()];
            try {
                input.readFully(pdf);
                require(input.read() == -1);
                verify(pdf, expected);
            } finally {
                Arrays.fill(pdf, (byte) 0);
            }
        } catch (IOException | RuntimeException | NoSuchAlgorithmException error) {
            System.exit(REJECTED);
        }
    }
}
