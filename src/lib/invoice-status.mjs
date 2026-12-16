export const sheetDestination = name => name ? `“${name}”` : 'your Google Sheet';

// A local draft, a Sheet record and an exported file are separate outcomes.
export function draftSaveStatus({ dirty, deviceSaved, baseRevision }) {
  if (dirty) return deviceSaved ? 'Draft saved on this device' : 'Draft not saved on this device';
  return baseRevision ? 'Invoice record saved to Google Sheet' : '';
}

export function invoiceSheetStatus({ dirty, baseRevision, sheetName }) {
  const destination = sheetDestination(sheetName);
  if (baseRevision && !dirty) return `Invoice record saved to ${destination}.`;
  if (baseRevision) return `Your latest changes are not saved to ${destination} yet.`;
  return dirty ? 'This draft has not been saved to Google Sheets.' : '';
}

export function invoiceSaveHelp({ connected, sheetName, reconnecting, available = true }) {
  if (connected) return `Save to Sheet keeps a record in ${sheetDestination(sheetName)}. Save & preview also creates your file.`;
  if (!available) return 'Google Sheet saving is unavailable on this website. You can still preview and download.';
  return `${reconnecting ? 'Reconnect to update your Sheet record.' : 'Connect a Sheet to save invoice records.'} You can preview and download without connecting.`;
}

export function exportSheetStatus({ savedToSheet, sheetName }) {
  return savedToSheet
    ? `Invoice record saved to ${sheetDestination(sheetName)}.`
    : 'Not saved to Google Sheets. This file will not appear in Past transactions until you save the invoice to a Sheet.';
}

export function businessSaveStatus({ dirty, deviceSaved, connected, sheetName, available = true }) {
  if (!dirty) return connected ? `Business details saved to ${sheetDestination(sheetName)}.` : '';
  const local = deviceSaved ? 'Business details saved on this device.' : 'Business changes are only in this tab.';
  if (!connected && !available) return local;
  return `${local} ${connected ? `Save business details to update ${sheetDestination(sheetName)}.` : 'Connect a Sheet to save them there.'}`;
}
