import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';

/// Amounts travel as integer minor-unit strings (cents) so no precision is lost. Display only; the server computes every total.
String formatMinor(String minor, String currency, int exponent) {
  final neg = minor.startsWith('-');
  var digits = neg ? minor.substring(1) : minor;
  if (exponent == 0) return '$currency ${neg ? '-' : ''}${_group(digits)}';
  digits = digits.padLeft(exponent + 1, '0');
  final whole = digits.substring(0, digits.length - exponent);
  final frac = digits.substring(digits.length - exponent);
  return '$currency ${neg ? '-' : ''}${_group(whole)}.$frac';
}

String _group(String s) => s.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');

/// "12.5" with exponent 2 -> "1250". Returns null for anything that is not a plain non-negative amount.
String? parseMajor(String text, int exponent) {
  final m = RegExp(r'^(\d{1,12})(?:\.(\d*))?$').firstMatch(text.trim().replaceAll(',', ''));
  if (m == null) return null;
  final frac = m.group(2) ?? '';
  if (frac.length > exponent) return null;
  final minor = (m.group(1)! + frac.padRight(exponent, '0')).replaceFirst(RegExp(r'^0+(?=\d)'), '');
  return minor;
}

/// A fresh key per user action: a double tap or a network retry of the same action replays instead of repeating.
Options idempotent() => Options(headers: {'Idempotency-Key': const Uuid().v4()});
