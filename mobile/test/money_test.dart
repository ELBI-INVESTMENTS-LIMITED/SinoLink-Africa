import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/money.dart';

void main() {
  test('formats minor units with grouping', () {
    expect(formatMinor('123456789', 'USD', 2), 'USD 1,234,567.89');
    expect(formatMinor('5', 'USD', 2), 'USD 0.05');
    expect(formatMinor('1500', 'JPY', 0), 'JPY 1,500');
  });

  test('parses what people type into minor units', () {
    expect(parseMajor('12.5', 2), '1250');
    expect(parseMajor('1,200', 2), '120000');
    expect(parseMajor('0.05', 2), '5');
    expect(parseMajor('7', 0), '7');
  });

  test('rejects malformed or over-precise amounts', () {
    for (final bad in ['', '-1', '1.234', 'abc', '1e3', '.5']) {
      expect(parseMajor(bad, 2), isNull, reason: bad);
    }
    expect(parseMajor('1.5', 0), isNull);
  });
}
