import writeXlsxFile, { type Cell, type Row, type Sheet } from 'write-excel-file/universal';
import type { CellValue, Table } from '@/domain/exportTable';

/** Turns domain tables into an .xlsx file (one sheet per table). */

function cell(value: CellValue, kind: Table['columns'][number]['kind'], bold = false): Cell {
  if (value === null || value === '') return bold ? { value: '', fontWeight: 'bold' } : null;
  if (kind === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // Spreadsheet dates have no time zone: use UTC midnight so the day never shifts.
    const [y, m, d] = value.split('-').map(Number);
    return { value: new Date(Date.UTC(y, m - 1, d)), type: Date, format: 'yyyy-mm-dd', fontWeight: bold ? 'bold' : undefined };
  }
  if (typeof value === 'number') {
    return { value, type: Number, format: kind === 'hours' ? '0.00' : undefined, fontWeight: bold ? 'bold' : undefined };
  }
  return { value: String(value), type: String, fontWeight: bold ? 'bold' : undefined, wrap: kind === 'text' && String(value).includes('\n') };
}

function sheet(table: Table): Sheet<Blob> {
  const header: Row = table.columns.map((c) => ({ value: c.label, fontWeight: 'bold', backgroundColor: '#EEEDFD' }));
  const body: Row[] = table.rows.map((row) => row.map((value, i) => cell(value, table.columns[i].kind)));
  const data: Row[] = [header, ...body];
  if (table.totals) data.push(table.totals.map((value, i) => cell(value, table.columns[i].kind, true)));
  return {
    sheet: table.name,
    data,
    columns: table.columns.map((c) => ({ width: c.width })),
    stickyRowsCount: 1,
  };
}

export async function tablesToXlsx(tables: Table[]): Promise<Uint8Array> {
  const blob = await writeXlsxFile(tables.map(sheet)).toBlob();
  return new Uint8Array(await blob.arrayBuffer());
}
