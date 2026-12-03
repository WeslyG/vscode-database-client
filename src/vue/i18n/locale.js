// The webview dictionaries cover a fixed set of languages, while VS Code reports a locale like
// 'zh-cn' or 'pt-br'. Anything we do not have must fall back to English: setting the locale to a
// string without messages made vue-i18n print the raw keys ('Design.Column.Select') in the UI.
export const SUPPORTED_LOCALES = ['en', 'ru', 'zh', 'ar', 'fr', 'ja', 'ko'];

export function resolveLocale(lang) {
    const base = String(lang || '').toLowerCase().split('-')[0];
    return SUPPORTED_LOCALES.includes(base) ? base : 'en';
}

export default resolveLocale;
