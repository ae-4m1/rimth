// Display language of the walk: the one chosen on the main dashboard. ?lang=en|ar wins; otherwise the dashboard's stored choice
// (localStorage key rimth.lang): Arabic only when Arabic was chosen, English otherwise, as the dashboard does.
export const EN = (() => {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'en' || q === 'ar') return q === 'en';
  try { return localStorage.getItem('rimth.lang') !== 'ar'; } catch { return true; }
})();
// tr(arabic, english): the text for the current language
export const tr = (ar, en) => (EN ? en : ar);
