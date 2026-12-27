import java.io.ByteArrayOutputStream;
import java.nio.file.Path;

import org.apache.commons.logging.LogFactory;
import org.apache.fontbox.util.BoundingBox;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.pdfparser.PDFParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.util.Version;

final class PdfBoxSmoke {
    private static void require(boolean condition) {
        if (!condition) {
            System.exit(2);
        }
    }

    private static void requireOrigin(Class<?> type, String jar) throws Exception {
        var source = type.getProtectionDomain().getCodeSource();
        require(source != null);
        require(Path.of(source.getLocation().toURI()).toRealPath().equals(Path.of(jar)));
    }

    public static void main(String[] args) throws Exception {
        require(args.length == 8);
        var runtime = Runtime.version().toString();
        require(runtime.equals(args[1]) || runtime.equals(args[1] + "-LTS"));
        require("Eclipse Adoptium".equals(System.getProperty("java.vendor")));
        require("OpenJDK 64-Bit Server VM".equals(System.getProperty("java.vm.name")));
        require("Linux".equals(System.getProperty("os.name")));
        require(args[3].equals(System.getProperty("os.arch")));
        var jre = Path.of(args[0]);
        require(Path.of(System.getProperty("java.home")).toRealPath().equals(jre));
        var scratch = jre.getParent().getParent();
        require(Path.of(System.getProperty("user.home")).equals(scratch));
        require(Path.of(System.getProperty("java.io.tmpdir")).equals(scratch));
        requireOrigin(PDFParser.class, args[4]);
        requireOrigin(RandomAccessReadBuffer.class, args[5]);
        requireOrigin(BoundingBox.class, args[6]);
        requireOrigin(LogFactory.class, args[7]);
        require(args[2].equals(Version.getVersion()));
        require(new BoundingBox(0, 0, 3, 4).getWidth() == 3);
        require(LogFactory.getLog(PdfBoxSmoke.class) != null);

        var bytes = new ByteArrayOutputStream();
        try (var generated = new PDDocument()) {
            generated.addPage(new PDPage(new PDRectangle(36, 72)));
            generated.save(bytes);
        }
        try (var source = new RandomAccessReadBuffer(bytes.toByteArray());
             var parsed = new PDFParser(source).parse(false)) {
            require(parsed.getNumberOfPages() == 1);
            var box = parsed.getPage(0).getMediaBox();
            require(box.getWidth() == 36 && box.getHeight() == 72);
        }
    }
}
