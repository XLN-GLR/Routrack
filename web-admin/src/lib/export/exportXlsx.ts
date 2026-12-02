/**
 * ROUTRACK — Generador Nativo OOXML (.xlsx) sin dependencias externas
 * Archivo: web-admin/src/lib/export/exportXlsx.ts
 *
 * Genera archivos Excel (.xlsx) 100% compatibles con Microsoft Excel y Google Sheets
 * mediante empaquetado ZIP estándar (método Store 0 + CRC-32 IEEE 802.3) y XML OOXML.
 */

import type { ReportShiftRow } from "./exportCsv";

const TEXT_ENCODER = new TextEncoder();

const HEADERS = [
  "Fecha",
  "Vendedor",
  "Correo Electrónico",
  "Hora Inicio",
  "Hora Fin",
  "Duración Estimada",
  "Kilómetros Recorridos (km)",
  "Total Visitas",
  "Visitas Verificadas",
  "Visitas Fuera de Rango",
  "Tasa de Efectividad",
  "Monto Pactado ($ USD)",
  "Estado de Jornada",
] as const;

interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

interface ZipEntryRecord {
  nameBytes: Uint8Array;
  data: Uint8Array;
  crc32: number;
  offset: number;
}

/**
 * Tabla precalculada CRC-32 IEEE 802.3 (polinomio 0xEDB88320).
 */
const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Calcula el CRC-32 IEEE 802.3 sobre un arreglo de bytes.
 */
function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Obtiene fecha y hora en formato MS-DOS para cabeceras ZIP.
 */
function getDosDateTime(now: Date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, now.getFullYear());
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const hours = now.getHours();
  const minutes = now.getMinutes();
  const seconds = Math.floor(now.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Empaqueta entradas en un archivo ZIP estándar (método Store = 0).
 */
function createZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const { dosTime, dosDate } = getDosDateTime();
  const records: ZipEntryRecord[] = [];

  let localTotalSize = 0;
  let centralTotalSize = 0;

  for (const entry of entries) {
    const nameBytes = TEXT_ENCODER.encode(entry.name);
    const crc32 = computeCrc32(entry.data);
    records.push({
      nameBytes,
      data: entry.data,
      crc32,
      offset: localTotalSize,
    });
    localTotalSize += 30 + nameBytes.length + entry.data.length;
    centralTotalSize += 46 + nameBytes.length;
  }

  const endOfCentralDirSize = 22;
  const totalSize = localTotalSize + centralTotalSize + endOfCentralDirSize;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  let cursor = 0;

  // 1. Local File Headers + Data
  for (const rec of records) {
    view.setUint32(cursor, 0x04034b50, true); // Local file header signature
    view.setUint16(cursor + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(cursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 8, 0, true); // Compression method: 0 (Store)
    view.setUint16(cursor + 10, dosTime, true);
    view.setUint16(cursor + 12, dosDate, true);
    view.setUint32(cursor + 14, rec.crc32, true);
    view.setUint32(cursor + 18, rec.data.length, true); // Compressed size
    view.setUint32(cursor + 22, rec.data.length, true); // Uncompressed size
    view.setUint16(cursor + 26, rec.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true); // Extra field length
    cursor += 30;

    output.set(rec.nameBytes, cursor);
    cursor += rec.nameBytes.length;

    output.set(rec.data, cursor);
    cursor += rec.data.length;
  }

  const centralDirOffset = cursor;

  // 2. Central Directory Headers
  for (const rec of records) {
    view.setUint32(cursor, 0x02014b50, true); // Central file header signature
    view.setUint16(cursor + 4, 20, true); // Version made by
    view.setUint16(cursor + 6, 20, true); // Version needed to extract
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 10, 0, true); // Compression method: 0 (Store)
    view.setUint16(cursor + 12, dosTime, true);
    view.setUint16(cursor + 14, dosDate, true);
    view.setUint32(cursor + 16, rec.crc32, true);
    view.setUint32(cursor + 20, rec.data.length, true);
    view.setUint32(cursor + 24, rec.data.length, true);
    view.setUint16(cursor + 28, rec.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // Extra field length
    view.setUint16(cursor + 32, 0, true); // File comment length
    view.setUint16(cursor + 34, 0, true); // Disk number start
    view.setUint16(cursor + 36, 0, true); // Internal file attributes
    view.setUint32(cursor + 38, 0, true); // External file attributes
    view.setUint32(cursor + 42, rec.offset, true); // Relative offset of local header
    cursor += 46;

    output.set(rec.nameBytes, cursor);
    cursor += rec.nameBytes.length;
  }

  // 3. End of Central Directory Record
  view.setUint32(cursor, 0x06054b50, true); // EOCD signature
  view.setUint16(cursor + 4, 0, true); // Number of this disk
  view.setUint16(cursor + 6, 0, true); // Disk where central directory starts
  view.setUint16(cursor + 8, records.length, true); // Entries on this disk
  view.setUint16(cursor + 10, records.length, true); // Total entries
  view.setUint32(cursor + 12, centralTotalSize, true); // Size of central directory
  view.setUint32(cursor + 16, centralDirOffset, true); // Offset of central directory
  view.setUint16(cursor + 20, 0, true); // Comment length

  return output;
}

/**
 * Escapa caracteres especiales XML y elimina caracteres de control inválidos en XML 1.0.
 */
function escapeXml(value: string): string {
  const sanitized = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  return sanitized
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Convierte un índice de columna base 0 en referencia de columna Excel (A, B, ..., Z, AA...).
 */
function columnIndexToLetter(index: number): string {
  let result = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

/**
 * Genera una celda de texto inlineStr bien escapada.
 */
function buildStringCell(ref: string, styleIndex: number, text: string): string {
  const escaped = escapeXml(text);
  const preserveSpace = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : "";
  return `<c r="${ref}" s="${styleIndex}" t="inlineStr"><is><t${preserveSpace}>${escaped}</t></is></c>`;
}

/**
 * Genera una celda numérica estándar (<v>).
 */
function buildNumberCell(ref: string, styleIndex: number, value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  return `<c r="${ref}" s="${styleIndex}"><v>${safeVal}</v></c>`;
}

/**
 * Genera el archivo [Content_Types].xml.
 */
function buildContentTypesXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '  <Default Extension="xml" ContentType="application/xml"/>',
    '  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    '  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    "</Types>",
  ].join("\n");
}

/**
 * Genera el archivo _rels/.rels.
 */
function buildRootRelsXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    "</Relationships>",
  ].join("\n");
}

/**
 * Genera el archivo xl/workbook.xml con la hoja "Jornada y Rendimiento".
 */
function buildWorkbookXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    "  <sheets>",
    '    <sheet name="Jornada y Rendimiento" sheetId="1" r:id="rId1"/>',
    "  </sheets>",
    "</workbook>",
  ].join("\n");
}

/**
 * Genera el archivo xl/_rels/workbook.xml.rels.
 */
function buildWorkbookRelsXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>',
    '  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    "</Relationships>",
  ].join("\n");
}

/**
 * Genera el archivo xl/styles.xml con estilos diferenciados:
 * - 0: Normal
 * - 1: Título en negrita grande
 * - 2: Encabezados con relleno #0F172A, texto blanco en negrita y bordes finos
 * - 3: Celda de texto con bordes suaves
 * - 4: Celda entera con bordes suaves
 * - 5: Celda decimal 0.0 (kilómetros) con bordes suaves
 * - 6: Celda moneda $#,##0.00 (monto pactado USD) con bordes suaves
 */
function buildStylesXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '  <numFmts count="2">',
    '    <numFmt numFmtId="164" formatCode="0.0"/>',
    '    <numFmt numFmtId="165" formatCode="$#,##0.00"/>',
    "  </numFmts>",
    '  <fonts count="3">',
    '    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>',
    '    <font><b/><sz val="14"/><color rgb="FF0F172A"/><name val="Calibri"/></font>',
    '    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
    "  </fonts>",
    '  <fills count="3">',
    '    <fill><patternFill patternType="none"/></fill>',
    '    <fill><patternFill patternType="gray125"/></fill>',
    '    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>',
    "  </fills>",
    '  <borders count="3">',
    "    <border><left/><right/><top/><bottom/><diagonal/></border>",
    '    <border><left style="thin"><color rgb="FF1E293B"/></left><right style="thin"><color rgb="FF1E293B"/></right><top style="thin"><color rgb="FF1E293B"/></top><bottom style="thin"><color rgb="FF1E293B"/></bottom><diagonal/></border>',
    '    <border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>',
    "  </borders>",
    '  <cellStyleXfs count="1">',
    '    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>',
    "  </cellStyleXfs>",
    '  <cellXfs count="7">',
    '    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    '    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    '    <xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    '    <xf numFmtId="1" fontId="0" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '    <xf numFmtId="164" fontId="0" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '    <xf numFmtId="165" fontId="0" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    "  </cellXfs>",
    '  <cellStyles count="1">',
    '    <cellStyle name="Normal" xfId="0" builtinId="0"/>',
    "  </cellStyles>",
    "</styleSheet>",
  ].join("\n");
}

/**
 * Calcula los anchos de columna óptimos en caracteres según encabezados y contenido.
 */
function computeColumnWidths(rows: ReportShiftRow[]): number[] {
  const widths: number[] = HEADERS.map((h) => h.length);

  for (const row of rows) {
    const cellLengths = [
      row.fecha.length,
      row.vendedor.length,
      row.email.length,
      row.hora_inicio.length,
      row.hora_fin.length,
      row.duracion_horas.length,
      row.kilometros.toFixed(1).length,
      String(row.visitas_totales).length,
      String(row.visitas_verificadas).length,
      String(row.visitas_fuera_rango).length,
      row.efectividad_porcentaje.length,
      `$${row.monto_pactado_usd.toFixed(2)}`.length + 2,
      row.estado_turno.length,
    ];

    for (let i = 0; i < cellLengths.length; i++) {
      if (cellLengths[i] > widths[i]) {
        widths[i] = cellLengths[i];
      }
    }
  }

  return widths.map((w) => Math.min(48, Math.max(12, w + 4)));
}

/**
 * Genera el archivo xl/worksheets/sheet1.xml con columnas autoajustadas,
 * fila de título, encabezados estilizados y filas de datos tipadas.
 */
function buildSheet1Xml(rows: ReportShiftRow[]): string {
  const colWidths = computeColumnWidths(rows);
  const colsXml = colWidths
    .map(
      (width, idx) =>
        `    <col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
    )
    .join("\n");

  const sheetRows: string[] = [];

  // Fila 1: Título del reporte
  const lastColLetter = columnIndexToLetter(HEADERS.length - 1);
  sheetRows.push(
    `    <row r="1" ht="28" customHeight="1">${buildStringCell(
      "A1",
      1,
      "ROUTRACK — Reporte de Jornadas y Rendimiento"
    )}</row>`
  );

  // Fila 2: Encabezados oficiales
  const headerCells = HEADERS.map((header, colIdx) => {
    const ref = `${columnIndexToLetter(colIdx)}2`;
    return buildStringCell(ref, 2, header);
  }).join("");
  sheetRows.push(`    <row r="2" ht="26" customHeight="1">${headerCells}</row>`);

  // Filas 3..N: Datos de jornadas
  rows.forEach((row, idx) => {
    const rowNum = idx + 3;
    const cells = [
      buildStringCell(`A${rowNum}`, 3, row.fecha),
      buildStringCell(`B${rowNum}`, 3, row.vendedor),
      buildStringCell(`C${rowNum}`, 3, row.email),
      buildStringCell(`D${rowNum}`, 3, row.hora_inicio),
      buildStringCell(`E${rowNum}`, 3, row.hora_fin),
      buildStringCell(`F${rowNum}`, 3, row.duracion_horas),
      buildNumberCell(`G${rowNum}`, 5, row.kilometros),
      buildNumberCell(`H${rowNum}`, 4, row.visitas_totales),
      buildNumberCell(`I${rowNum}`, 4, row.visitas_verificadas),
      buildNumberCell(`J${rowNum}`, 4, row.visitas_fuera_rango),
      buildStringCell(`K${rowNum}`, 3, row.efectividad_porcentaje),
      buildNumberCell(`L${rowNum}`, 6, row.monto_pactado_usd),
      buildStringCell(`M${rowNum}`, 3, row.estado_turno),
    ].join("");
    sheetRows.push(`    <row r="${rowNum}" ht="20" customHeight="1">${cells}</row>`);
  });

  const lastRowNum = Math.max(2, rows.length + 2);

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `  <dimension ref="A1:${lastColLetter}${lastRowNum}"/>`,
    "  <sheetViews>",
    '    <sheetView workbookViewId="0">',
    '      <pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>',
    "    </sheetView>",
    "  </sheetViews>",
    "  <cols>",
    colsXml,
    "  </cols>",
    "  <sheetData>",
    sheetRows.join("\n"),
    "  </sheetData>",
    '  <mergeCells count="1">',
    `    <mergeCell ref="A1:${lastColLetter}1"/>`,
    "  </mergeCells>",
    "</worksheet>",
  ].join("\n");
}

/**
 * Genera el nombre de archivo normalizado para Excel:
 * reporte-jornadas-YYYY-MM-DD.xlsx
 */
export function buildXlsxFileName(dateStr?: string): string {
  const datePart =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? dateStr
      : new Date().toISOString().slice(0, 10);
  return `reporte-jornadas-${datePart}.xlsx`;
}

/**
 * Genera el binario completo .xlsx (OOXML empaquetado en ZIP) a partir de filas de jornada.
 */
export function generateShiftsXlsx(rows: ReportShiftRow[]): Uint8Array {
  const entries: ZipEntryInput[] = [
    { name: "[Content_Types].xml", data: TEXT_ENCODER.encode(buildContentTypesXml()) },
    { name: "_rels/.rels", data: TEXT_ENCODER.encode(buildRootRelsXml()) },
    { name: "xl/workbook.xml", data: TEXT_ENCODER.encode(buildWorkbookXml()) },
    { name: "xl/_rels/workbook.xml.rels", data: TEXT_ENCODER.encode(buildWorkbookRelsXml()) },
    { name: "xl/styles.xml", data: TEXT_ENCODER.encode(buildStylesXml()) },
    { name: "xl/worksheets/sheet1.xml", data: TEXT_ENCODER.encode(buildSheet1Xml(rows)) },
  ];

  return createZipArchive(entries);
}

/**
 * Dispara la descarga del archivo .xlsx en el navegador del usuario de forma automática.
 */
export function downloadXlsxFile(bytes: Uint8Array, fileName: string): boolean {
  try {
    if (typeof window === "undefined" || !window.document) return false;

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", fileName);
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}
