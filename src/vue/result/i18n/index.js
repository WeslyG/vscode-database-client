import { createI18n } from 'vue-i18n';

const locale = 'en';

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale,
  fallbackLocale: 'en',
  messages: {
    zh: require('./lang/zh').default,
    en: require('./lang/en').default,
    ru: require('./lang/ru').default
  }
});

export default i18n;
