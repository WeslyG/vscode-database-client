import { createI18n } from 'vue-i18n';

const locale = 'en';

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale,
  fallbackLocale: 'en',
  // A key that is plain English is deliberately absent from the dictionaries: vue-i18n prints the
  // key, and the key is the text. The warnings for that filled the webview console with one line
  // per key on every render. The keys that must exist - the identifier-like ones - are pinned by
  // test/webviewI18n.test.js instead.
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    zh: require('./lang/zh').default,
    en: require('./lang/en').default,
    ar: require('./lang/ar').default,
    fr: require('./lang/fr').default,
    ja: require('./lang/ja').default,
    ko: require('./lang/ko').default,
    ru: require('./lang/ru').default
  }
});

export default i18n;
