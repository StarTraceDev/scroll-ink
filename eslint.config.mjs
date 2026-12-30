import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({ baseDirectory: __dirname });

/**
 * ESLint 配置（Flat Config）。
 * 约定：
 * - 只启用「能抓出真问题」的规则，不承担格式化职责（格式化交给 Prettier）；
 * - 新增或调整规则需在 docs/开发规范.md「代码质量」中登记理由。
 */
const eslintConfig = [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      /** 显式 any 一律拦截：需要逃逸时用 unknown + 类型守卫 */
      '@typescript-eslint/no-explicit-any': 'error',
      /** 纯类型引用必须走 import type，避免把类型残留进运行时代码 */
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      /** 允许下划线前缀的占位参数（如 (_req, { params })） */
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      /** 生产代码不留裸 console，warn/error 例外 */
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-debugger': 'error',
      eqeqeq: ['error', 'always'],
      'prefer-const': 'error',
    },
  },
  {
    ignores: ['node_modules/**', '.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'coverage/**', 'temp/**', 'docs/design-verify/**'],
  },
];

export default eslintConfig;
