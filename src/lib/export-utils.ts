import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ExportTablePayload {
  title: string;
  subtitle: string;
  fileName: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportToCsv(payload: ExportTablePayload) {
  const escape = (val: string | number) => {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [
    payload.columns.map(escape).join(','),
    ...payload.rows.map((r) => r.map(escape).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `${payload.fileName}.csv`);
}

export async function exportToExcel(payload: ExportTablePayload) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SV AttendEase';
  wb.created = new Date();
  const sheet = wb.addWorksheet('Report');

  sheet.addRow([payload.title]);
  sheet.getRow(1).font = { size: 14, bold: true };
  sheet.addRow([payload.subtitle]);
  sheet.getRow(2).font = { size: 10, italic: true, color: { argb: 'FF475569' } };
  sheet.addRow([]);

  const headerRow = sheet.addRow(payload.columns);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });

  for (const r of payload.rows) {
    sheet.addRow(r);
  }

  sheet.columns.forEach((col, i) => {
    const headerLen = (payload.columns[i] || '').length;
    let maxLen = headerLen + 4;
    for (const r of payload.rows) {
      const len = String(r[i] ?? '').length + 2;
      if (len > maxLen) maxLen = len;
    }
    col.width = Math.min(44, Math.max(12, maxLen));
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(blob, `${payload.fileName}.xlsx`);
}

export function exportToPdf(payload: ExportTablePayload) {
  const doc = new jsPDF({
    orientation: payload.columns.length > 6 ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(payload.title, 40, 44);

  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(payload.subtitle, 40, 62);

  autoTable(doc, {
    startY: 78,
    head: [payload.columns],
    body: payload.rows.map((r) => r.map((v) => String(v ?? ''))),
    styles: {
      fontSize: 8.5,
      cellPadding: 6,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 40, right: 40 },
  });

  doc.save(`${payload.fileName}.pdf`);
}
