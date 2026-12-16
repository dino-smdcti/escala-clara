import { describe, expect, it } from 'vitest';
import { moneyText, parseMoney, typingMoney } from './ui';

describe('campo de dinheiro', () => {
  it('mostra o valor com ponto de milhar', () => {
    expect(moneyText(140000)).toBe('140.000');
    expect(moneyText(1234.5)).toBe('1.234,50');
    expect(moneyText(350)).toBe('350');
    expect(moneyText(null)).toBe('');
  });

  it('reformata enquanto a pessoa digita', () => {
    expect(typingMoney('1400')).toBe('1.400');
    expect(typingMoney('1.4000')).toBe('14.000');
    expect(typingMoney('140.0001')).toBe('1.400.001');
    expect(typingMoney('1.400,')).toBe('1.400,');
    expect(typingMoney('1.400,505')).toBe('1.400,50');
    expect(typingMoney(',5')).toBe('0,5');
    expect(typingMoney('00012')).toBe('12');
    expect(typingMoney('')).toBe('');
  });

  it('lê o valor digitado', () => {
    expect(parseMoney('140.000')).toBe(140000);
    expect(parseMoney('1.234,56')).toBe(1234.56);
    expect(parseMoney('1.400,')).toBe(1400);
    expect(parseMoney('')).toBeNull();
  });
});
