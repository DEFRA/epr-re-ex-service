/**
 * @type {Options}
 */
export default {
  tabWidth: 2,
  semi: false,
  singleQuote: true,
  trailingComma: 'none',
  overrides: [
    {
      files: '*.md',
      options: { proseWrap: 'always', printWidth: 100 }
    }
  ]
}
/**
 * @import { Options } from 'prettier'
 */
