import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'
import prettier from 'eslint-config-prettier'

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'docs/**',
      'mods/**',
      'coverage/**',
      'tools/map-studio/dist/**',
      'tools/map-studio/.vite/**',
      'tools/map-studio/node_modules/**',
      'tools/map-studio/coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ['**/*.{ts,tsx,vue}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      // 现有代码有大量 any（工作流 D 收敛），先保留为 warning 不阻塞
      '@typescript-eslint/no-explicit-any': 'warn',
      // 现有 29 处 Function 类型（插件 API/事件处理器签名），替换为精确签名属重构，先保留 warning
      '@typescript-eslint/no-unsafe-function-type': 'warn',
      // tsc 的 noUnusedLocals/noUnusedParameters 已覆盖，避免双重报错
      '@typescript-eslint/no-unused-vars': 'off',
      'no-unused-vars': 'off',
      // 现有空 catch 块都有注释说明
      'no-empty': ['error', { allowEmptyCatch: true }],
      // App.vue 等既有单词组件名
      'vue/multi-word-component-names': 'off',
    },
  },
  {
    files: ['tools/map-studio/**/*.{ts,vue}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    files: ['scripts/map-studio/**/*.{ts,mjs}', 'scripts/map-studio.mjs'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  prettier,
)
