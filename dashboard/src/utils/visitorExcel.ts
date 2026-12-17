import type { VisitorRecord } from '../types';
import { downloadBlob } from './zip';

interface LoadedImage {
  buffer: ArrayBuffer;
  extension: 'jpeg' | 'png';
}

const loadImageForExcel = async (url: string): Promise<LoadedImage | null> => {
  try {
    let blob: Blob;
    if (url.startsWith('data:')) {
      const res = await fetch(url);
      blob = await res.blob();
    } else {
      const res = await fetch(url);
      if (!res.ok) return null;
      blob = await res.blob();
    }

    const type = blob.type.toLowerCase();
    if (type.includes('png')) {
      return { buffer: await blob.arrayBuffer(), extension: 'png' };
    }
    if (type.includes('jpeg') || type.includes('jpg')) {
      return { buffer: await blob.arrayBuffer(), extension: 'jpeg' };
    }

    // Convert WebP or unknown image types to JPEG via canvas so ExcelJS can embed them.
    if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const jpegBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9),
        );
        bitmap.close();
        if (jpegBlob) {
          return { buffer: await jpegBlob.arrayBuffer(), extension: 'jpeg' };
        }
      }
      bitmap.close();
    }

    // Fallback to jpeg if extension hints at it
    return { buffer: await blob.arrayBuffer(), extension: 'jpeg' };
  } catch {
    return null;
  }
};

export interface VisitorExcelOptions {
  visitors: VisitorRecord[];
  filename: string;
  slaMinutes: number;
  isBookingPurpose: (purpose?: string) => boolean;
}

export const exportVisitorsExcel = async ({
  visitors,
  filename,
  slaMinutes,
  isBookingPurpose,
}: VisitorExcelOptions): Promise<{ totalVisitors: number; savedImages: number; failedImages: number }> => {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Capermint Showroom Intelligence';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Visitors', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    { header: 'Visitor ID', key: 'visitorId', width: 18 },
    { header: 'Entry Photo', key: 'entryPhoto', width: 13 },
    { header: 'Exit Photo', key: 'exitPhoto', width: 13 },
    { header: 'Date', key: 'date', width: 13 },
    { header: 'First Seen Time', key: 'firstSeenTime', width: 15 },
    { header: 'Last Seen Time', key: 'lastSeenTime', width: 15 },
    { header: 'Exit Time', key: 'exitTime', width: 14 },
    { header: 'Visit Purpose', key: 'visitPurpose', width: 18 },
    { header: 'Outcome', key: 'outcome', width: 14 },
    { header: 'Assigned Salesperson', key: 'salesperson', width: 20 },
    { header: 'Customer Name', key: 'customerName', width: 20 },
    { header: 'Customer Phone', key: 'customerPhone', width: 16 },
    { header: 'Duration (Mins)', key: 'durationMinutes', width: 15 },
    { header: 'Wait Time', key: 'waitTime', width: 13 },
    { header: 'Waiting SLA Status', key: 'slaStatus', width: 20 },
    { header: 'Tagging Status', key: 'taggingStatus', width: 15 },
    { header: 'Zone', key: 'zone', width: 18 },
    { header: 'Staff Notes', key: 'staffNotes', width: 28 },
    { header: 'System Notes', key: 'systemNotes', width: 28 },
  ];

  // Style header row
  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E40AF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columns.length },
  };

  // Fetch entry & exit photos in bounded batches
  const entryImages = new Map<number, LoadedImage>();
  const exitImages = new Map<number, LoadedImage>();
  let savedImages = 0;
  let failedImages = 0;

  const tasks: { idx: number; kind: 'entry' | 'exit'; url: string }[] = [];
  visitors.forEach((v, idx) => {
    if (v.avatarUrl) tasks.push({ idx, kind: 'entry', url: v.avatarUrl });
    if (v.exitAvatarUrl) tasks.push({ idx, kind: 'exit', url: v.exitAvatarUrl });
  });

  const BATCH_SIZE = 6;
  for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
    const batch = tasks.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (t) => ({ task: t, img: await loadImageForExcel(t.url) })),
    );
    for (const { task, img } of results) {
      if (!img) {
        failedImages++;
        continue;
      }
      if (task.kind === 'entry') entryImages.set(task.idx, img);
      else exitImages.set(task.idx, img);
      savedImages++;
    }
  }

  visitors.forEach((v, idx) => {
    const entryImg = entryImages.get(idx);
    const exitImg = exitImages.get(idx);

    const row = sheet.addRow({
      visitorId: v.visitorId,
      entryPhoto: entryImg ? '' : v.avatarUrl ? 'Unavailable' : '',
      exitPhoto: exitImg ? '' : v.exitAvatarUrl ? 'Unavailable' : '',
      date: v.date,
      firstSeenTime: v.firstSeenTime,
      lastSeenTime: v.lastSeenTime || 'In Showroom',
      exitTime: v.exitTime || 'Active',
      visitPurpose: v.visitPurpose || 'Untagged',
      outcome: v.visitOutcome || (isBookingPurpose(v.visitPurpose ?? undefined) ? 'Booked' : ''),
      salesperson: v.assignedSalesperson || 'Unassigned',
      customerName: v.customerName || '',
      customerPhone: v.customerPhone || '',
      durationMinutes: v.durationMinutes,
      waitTime: v.waitingFormatted || `${v.waitingSeconds || 0}s`,
      slaStatus: v.waitingBreach ? `SLA Breach (>${slaMinutes}m)` : v.isWaiting ? 'Currently Waiting' : 'Attended',
      taggingStatus: v.taggingStatus,
      zone: v.zoneEntered || 'Showroom Floor',
      staffNotes: v.staffNotes || '',
      systemNotes: v.notes || '',
    });

    const hasPhoto = Boolean(entryImg || exitImg);
    row.height = hasPhoto ? 64 : 20;
    row.eachCell((cell) => {
      cell.alignment = { vertical: 'middle', wrapText: true };
    });

    const excelRow0Based = idx + 1; // Row 1 is header (index 0), data starts at index 1
    if (entryImg) {
      const imageId = workbook.addImage({
        buffer: entryImg.buffer,
        extension: entryImg.extension,
      });
      sheet.addImage(imageId, {
        tl: { col: 1.1, row: excelRow0Based + 0.08 } as never,
        ext: { width: 72, height: 72 },
        editAs: 'oneCell',
      });
    }
    if (exitImg) {
      const imageId = workbook.addImage({
        buffer: exitImg.buffer,
        extension: exitImg.extension,
      });
      sheet.addImage(imageId, {
        tl: { col: 2.1, row: excelRow0Based + 0.08 } as never,
        ext: { width: 72, height: 72 },
        editAs: 'oneCell',
      });
    }
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(filename, blob);

  return { totalVisitors: visitors.length, savedImages, failedImages };
};
