/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A minimal .xlsx writer (Office Open XML zipped with fflate): one sheet, a bold header row, numbers as
// numbers, bold group rows with Excel's own row outline (the + / − buttons fold the groups like the table).
import { strToU8, zipSync } from "fflate";

export type Cell = string | number | null;

export interface SheetRow {
  cells: Cell[];
  bold?: boolean;
  level?: number; // outline level 0–7
}

const esc = (s: string) =>
  s
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
    // characters XML 1.0 does not allow
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Decimals a number can be displayed with: 0 … 3. */
const DIGITS = [0, 1, 2, 3];
/** Styles: 0 plain, 1 bold, 2 + d a number with d decimals, 6 + d the same in bold. */
const numberStyle = (digits: number | undefined, bold?: boolean) =>
  (bold ? 6 : 2) + (DIGITS.includes(digits ?? 2) ? (digits ?? 2) : 2);
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="${DIGITS.length}">${DIGITS.map((d) => `<numFmt numFmtId="${164 + d}" formatCode="#,##0${d ? `.${"0".repeat(d)}` : ""}"/>`).join("")}</numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${2 + 2 * DIGITS.length}">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
${DIGITS.map((d) => `<xf numFmtId="${164 + d}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join("")}
${DIGITS.map((d) => `<xf numFmtId="${164 + d}" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`).join("")}
</cellXfs>
</styleSheet>`;

export function xlsx(
  sheetName: string,
  header: string[],
  rows: SheetRow[],
  opts: { widths?: number[]; filter?: boolean; digits?: (number | undefined)[] } = {},
): Uint8Array {
  const widths = opts.widths ?? [];
  const all: SheetRow[] = [{ cells: header, bold: true }, ...rows];
  let maxLevel = 0;
  for (const r of rows) maxLevel = Math.max(maxLevel, r.level ?? 0);
  const body = all
    .map((r, ri) => {
      const lvl = r.level ? ` outlineLevel="${Math.min(r.level, 7)}"` : "";
      const cells = r.cells
        .map((c, ci) => {
          if (c == null || c === "") return "";
          const ref = `${colName(ci)}${ri + 1}`;
          // rounded to 6 decimals: sums carry float tails (123.67999999999999)
          if (typeof c === "number" && isFinite(c))
            return `<c r="${ref}" s="${numberStyle(opts.digits?.[ci], r.bold)}"><v>${Math.round(c * 1e6) / 1e6}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${r.bold ? ' s="1"' : ""}><is><t xml:space="preserve">${esc(String(c))}</t></is></c>`;
        })
        .join("");
      return `<row r="${ri + 1}"${lvl}>${cells}</row>`;
    })
    .join("");
  const cols = header
    .map((h, i) => {
      // a loop, not Math.max(...rows): a spread of 100 000 rows overflows the call stack
      let w = widths[i] ?? h.length + 2;
      if (widths[i] == null) for (const r of all) w = Math.max(w, String(r.cells[i] ?? "").length + 2);
      w = Math.min(w, 60);
      return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
    })
    .join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetPr><outlinePr summaryBelow="0"/></sheetPr>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"${maxLevel ? ` outlineLevelRow="${maxLevel}"` : ""}/>
<cols>${cols}</cols><sheetData>${body}</sheetData>
${opts.filter ? `<autoFilter ref="A1:${colName(header.length - 1)}${all.length}"/>` : ""}
</worksheet>`;
  const name = esc(sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet");
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets>${
      opts.filter
        ? `
<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${name.replace(/'/g, "''")}'!$A$1:$${colName(header.length - 1)}$${all.length}</definedName></definedNames>`
        : ""
    }
</workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    "xl/styles.xml": strToU8(STYLES),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}
