import { chooseSheet as choose, prepareGoogle as prepare } from 'sheet-connect';

export { preparePicker } from 'sheet-connect';
export const prepareGoogle = (config, onToken, onError) => prepare(config, onToken, onError, {
  unavailable: 'Google Sheet connection is unavailable on this website. You can still preview and download invoices.',
  popup: 'Google sign-in was closed or blocked. Try the connection button again and allow the sign-in popup. Your draft is still here.',
});
export const chooseSheet = (config, token) => choose(config, token, 'Choose your private invoice Sheet');
