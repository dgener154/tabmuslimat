import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'gas/**/*', 'subdomain-package/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
