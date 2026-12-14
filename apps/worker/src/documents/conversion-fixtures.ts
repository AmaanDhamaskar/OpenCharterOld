import { crc32, deflateRawSync, deflateSync } from "node:zlib";

type ZipFixtureValue = string | Buffer;
type ZipFixtureEntry = [string, ZipFixtureValue, declared?: ZipFixtureValue];
type ZipDescriptor = "signed" | "unsigned";

export function zip(entries: ZipFixtureEntry[], descriptor?: ZipDescriptor) {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const [name, contents, declared] of entries) {
    const path = Buffer.from(name);
    const data = Buffer.from(contents);
    const declaredData = declared === undefined ? data : Buffer.from(declared);
    const compressed = deflateRawSync(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    if (descriptor) header.writeUInt16LE(8, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(declaredData), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(declaredData.length, 22);
    header.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(offset, 42);
    let trailer = Buffer.alloc(0);
    if (descriptor) {
      const signatureLength = descriptor === "signed" ? 4 : 0;
      trailer = Buffer.alloc(signatureLength + 12);
      if (signatureLength) trailer.writeUInt32LE(0x08074b50);
      header.copy(trailer, signatureLength, 14, 26);
      header.fill(0, 14, 26);
    }
    local.push(header, path, compressed, trailer);
    directory.push(entry, path);
    offset += header.length + path.length + compressed.length + trailer.length;
    directorySize += entry.length + path.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...directory, end]);
}

const schemas = "http://schemas.openxmlformats.org";
const relationNamespace = `${schemas}/officeDocument/2006/relationships`;

function relationship(role: string, target: string, extra = "") {
  return `<Relationship Id="rId1" Type="${relationNamespace}/${role}" Target="${target}" ${extra}/>`;
}

export function relationships(...elements: string[]) {
  return `<Relationships xmlns="${schemas}/package/2006/relationships">${elements.join("")}</Relationships>`;
}

type FixturePart = [
  name: string,
  data: ZipFixtureValue,
  mimeSuffix: string,
  declared?: ZipFixtureValue,
];
function office(
  parts: FixturePart[],
  rootRels = "",
  extras: FixturePart[] = [],
  descriptor?: ZipDescriptor,
) {
  const [main] = parts;
  const all = [...parts, ...extras];
  const entries: ZipFixtureEntry[] = [
    [
      "[Content_Types].xml",
      `<Types xmlns="${schemas}/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      ${all
        .filter(([, , mime]) => mime !== "")
        .map(
          ([name, , mime]) =>
            `<Override PartName="/${name}" ContentType="${mime.includes("/") ? mime : `application/vnd.openxmlformats-officedocument.${mime}+xml`}"/>`,
        )
        .join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      relationships(relationship("officeDocument", main[0]), rootRels),
    ],
    ...all.map(([name, data, , declared]): ZipFixtureEntry => [
      name,
      data,
      declared,
    ]),
  ];
  return zip(entries, descriptor);
}

export function docx(
  content?: ZipFixtureValue,
  rootRels = "",
  extras: FixturePart[] = [],
  descriptor?: ZipDescriptor,
) {
  return office(
    [
      [
        "word/document.xml",
        content ??
          `<w:document xmlns:w="${schemas}/wordprocessingml/2006/main"><w:body>
        <w:p><w:r><w:t>Fictional agreement</w:t></w:r></w:p>
        <w:p><w:r><w:br w:type="page"/><w:t>Second fictional page</w:t></w:r></w:p>
        </w:body></w:document>`,
        "wordprocessingml.document.main",
      ],
    ],
    rootRels,
    extras,
    descriptor,
  );
}

export function docxWithImage(
  format: "png" | "jpeg",
  bytes: Buffer,
  { imageOnly = false } = {},
) {
  const image = `media/fictional.${format}`;
  return docx(
    `<w:document xmlns:w="${schemas}/wordprocessingml/2006/main"
        xmlns:r="${relationNamespace}"
        xmlns:wp="${schemas}/drawingml/2006/wordprocessingDrawing"
        xmlns:a="${schemas}/drawingml/2006/main"
        xmlns:pic="${schemas}/drawingml/2006/picture">
      <w:body><w:p>${imageOnly ? "" : "<w:r><w:t>Fictional agreement</w:t></w:r>"}<w:r><w:drawing>
        <wp:inline><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="Fixture"/>
          <a:graphic><a:graphicData uri="${schemas}/drawingml/2006/picture"><pic:pic>
            <pic:nvPicPr><pic:cNvPr id="0" name="Fixture"/><pic:cNvPicPr/></pic:nvPicPr>
            <pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
            <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm>
              <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
          </pic:pic></a:graphicData></a:graphic>
        </wp:inline>
      </w:drawing></w:r></w:p></w:body>
    </w:document>`,
    "",
    [
      [
        "word/_rels/document.xml.rels",
        relationships(relationship("image", image)),
        "",
      ],
      [`word/${image}`, bytes, `image/${format}`],
    ],
  );
}

export function png(
  width = 2,
  height = 2,
  raster = deflateSync(Buffer.from([0, 84, 200, 0, 147, 30])),
  {
    depth = 8,
    colorType = 0,
    compression = 0,
    filter = 0,
    interlace = 0,
    palette,
  }: {
    depth?: number;
    colorType?: number;
    compression?: number;
    filter?: number;
    interlace?: number;
    palette?: Buffer;
  } = {},
) {
  function chunk(name: string, payload: Buffer) {
    const frame = Buffer.alloc(12 + payload.length);
    frame.writeUInt32BE(payload.length);
    frame.write(name, 4, "ascii");
    payload.copy(frame, 8);
    frame.writeUInt32BE(crc32(frame.subarray(4, -4)), frame.length - 4);
    return frame;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = colorType;
  header[10] = compression;
  header[11] = filter;
  header[12] = interlace;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    ...(palette ? [chunk("PLTE", palette)] : []),
    chunk("IDAT", raster),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// An 8-by-8 grayscale gradient encoded as a progressive JPEG.
export const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wgALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAf/aAAgBAQAAAAE//8QAFhAAAwAAAAAAAAAAAAAAAAAAAAIF/9oACAEBAAEFAkjn/8QAFRABAQAAAAAAAAAAAAAAAAAAADL/2gAIAQEABj8Cl//EABYQAAMAAAAAAAAAAAAAAAAAAAAB8P/aAAgBAQABPyGCP//aAAgBAQAAABB//8QAFRABAQAAAAAAAAAAAAAAAAAAADH/2gAIAQEAAT8Qiv/Z",
  "base64",
);

export function xlsx() {
  return office([
    [
      "xl/workbook.xml",
      `<workbook xmlns="${schemas}/spreadsheetml/2006/main" xmlns:r="${relationNamespace}">
      <sheets><sheet name="Fictional" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "spreadsheetml.sheet.main",
    ],
    [
      "xl/_rels/workbook.xml.rels",
      relationships(relationship("worksheet", "worksheets/sheet1.xml")),
      "",
    ],
    [
      "xl/worksheets/sheet1.xml",
      `<worksheet xmlns="${schemas}/spreadsheetml/2006/main"><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>Fictional ledger</t></is></c></row>
      </sheetData></worksheet>`,
      "spreadsheetml.worksheet",
    ],
  ]);
}

export function pptx() {
  return office([
    [
      "ppt/presentation.xml",
      `<p:presentation xmlns:p="${schemas}/presentationml/2006/main" xmlns:r="${relationNamespace}">
      <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
      <p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>
      </p:presentation>`,
      "presentationml.presentation.main",
    ],
    [
      "ppt/_rels/presentation.xml.rels",
      relationships(relationship("slide", "slides/slide1.xml")),
      "",
    ],
    [
      "ppt/slides/slide1.xml",
      `<p:sld xmlns:p="${schemas}/presentationml/2006/main" xmlns:a="${schemas}/drawingml/2006/main">
      <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="6096000" cy="914400"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="2400"/><a:t>Fictional slides</a:t>
      </a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      "presentationml.slide",
    ],
  ]);
}

export function pdf(
  text: string[],
  options: {
    signature?: boolean;
    extraObject?: string;
    image?: boolean;
    pageStream?: string;
  } = {},
) {
  const contents = text.map((page, index) => {
    const lines = page.split("\n");
    const fontSize = lines.length > 1 ? 10 : 5;
    const lineHeight = fontSize + 2;
    const width = lines.length > 1 ? 1200 : 612;
    const height = Math.max(792, lines.length * lineHeight + 100);
    const stream =
      options.pageStream ??
      (options.image
        ? "q 10 0 0 10 72 600 cm /Im0 Do Q"
        : page
          ? `BT /F1 ${fontSize} Tf ${lineHeight} TL 72 ${height - 72} Td (${lines.join(") Tj T* (")}) Tj ET`
          : "");
    return [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources
        << /Font << /F1 3 0 R >> ${options.image ? "/XObject << /Im0 4 0 R >>" : ""} >>
        /Contents ${index * 2 + 6} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ];
  });
  const signature = options.signature
    ? ` /AcroForm << /SigFlags 3 /Fields [${contents.length * 2 + 5} 0 R] >>`
    : "";
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R${signature} >>`,
    `<< /Type /Pages /Count ${text.length} /Kids [${text.map((_, index) => `${index * 2 + 5} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    options.image
      ? "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n0\nendstream"
      : "null",
    ...contents.flat(),
  ];
  if (options.signature) {
    objects.push(
      "<< /FT /Sig /T (Fictional signature) /V << /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /Contents <00000000> /ByteRange [0 1 2 3] >> >>",
    );
  }
  if (options.extraObject) objects.push(options.extraObject);

  let data = "%PDF-1.7\n";
  const xref = ["0000000000 65535 f \n"];
  objects.forEach((object, index) => {
    xref.push(`${String(data.length).padStart(10, "0")} 00000 n \n`);
    data += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  data += `xref\n0 ${xref.length}\n${xref.join("")}trailer\n<< /Size ${xref.length} /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF\n`;
  return Buffer.from(data);
}
