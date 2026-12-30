import { describe, expect, it } from 'vitest';
import {
  EMAIL_MAX_LENGTH,
  isLikelyEmail,
  isValidLoginForm,
  validateLoginForm,
} from '@/lib/login-validation';

/**
 * 登录表单客户端校验测试。
 * 规则必须与后端 zod schema 对齐，否则会出现「前端放行、后端 422」的错位。
 */
describe('isLikelyEmail', () => {
  it('常见合法邮箱通过', () => {
    expect(isLikelyEmail('admin@example.com')).toBe(true);
    expect(isLikelyEmail('a.b+tag@mail.example.co')).toBe(true);
    expect(isLikelyEmail('  admin@example.com  ')).toBe(true);
  });

  it('缺 @、缺域名点、多 @、空串一律不通过', () => {
    expect(isLikelyEmail('')).toBe(false);
    expect(isLikelyEmail('admin')).toBe(false);
    expect(isLikelyEmail('admin@')).toBe(false);
    expect(isLikelyEmail('@example.com')).toBe(false);
    expect(isLikelyEmail('admin@example')).toBe(false);
    expect(isLikelyEmail('a@b@example.com')).toBe(false);
    expect(isLikelyEmail('admin@.com')).toBe(false);
    expect(isLikelyEmail('admin@example.')).toBe(false);
  });

  it('超长邮箱不通过', () => {
    expect(isLikelyEmail(`${'a'.repeat(EMAIL_MAX_LENGTH)}@example.com`)).toBe(false);
  });
});

describe('validateLoginForm', () => {
  it('完整合法输入无错误', () => {
    expect(validateLoginForm({ email: 'admin@example.com', password: 'secret123' })).toEqual({});
    expect(isValidLoginForm({ email: 'admin@example.com', password: 'secret123' })).toBe(true);
  });

  it('邮箱为空与格式错误给出不同提示', () => {
    expect(validateLoginForm({ email: '', password: 'x' }).email).toBe('请输入邮箱');
    expect(validateLoginForm({ email: '   ', password: 'x' }).email).toBe('请输入邮箱');
    expect(validateLoginForm({ email: 'admin', password: 'x' }).email).toBe('邮箱格式不正确');
  });

  it('密码为空与超长分别拦截', () => {
    expect(validateLoginForm({ email: 'admin@example.com', password: '' }).password).toBe(
      '请输入密码',
    );
    const long = 'x'.repeat(201);
    expect(validateLoginForm({ email: 'admin@example.com', password: long }).password).toBe(
      '密码过长',
    );
  });

  it('两项都错时同时返回（便于一次性提示）', () => {
    const errors = validateLoginForm({ email: '', password: '' });
    expect(errors.email).toBeDefined();
    expect(errors.password).toBeDefined();
    expect(isValidLoginForm({ email: '', password: '' })).toBe(false);
  });
});