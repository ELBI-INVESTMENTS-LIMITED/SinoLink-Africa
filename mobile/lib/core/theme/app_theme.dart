import 'package:flutter/material.dart';

/// Tokens from the approved Milestone 2 prototype.
class AppColors {
  static const primary = Color(0xFF0B5D4B);
  static const primaryDark = Color(0xFF084437);
  static const tint = Color(0xFFE1F0EA);
  static const text = Color(0xFF10211C);
  static const text2 = Color(0xFF3E4A45);
  static const muted = Color(0xFF5B6B65);
  static const border = Color(0xFFDDE3DF);
  static const surface = Color(0xFFF4F6F3);
  static const amber = Color(0xFFF2A900);
  static const error = Color(0xFFB3261E);
  static const info = Color(0xFF1B5FA8);
}

ThemeData buildTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: AppColors.primary).copyWith(
    primary: AppColors.primary,
    onPrimary: Colors.white,
    secondary: AppColors.amber,
    error: AppColors.error,
    surface: Colors.white,
    onSurface: AppColors.text,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: AppColors.surface,
    appBarTheme: const AppBarTheme(
      backgroundColor: AppColors.primaryDark,
      foregroundColor: Colors.white,
    ),
    inputDecorationTheme: InputDecorationTheme(
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(8),
        borderSide: const BorderSide(color: AppColors.border),
      ),
      filled: true,
      fillColor: Colors.white,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(48),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
    ),
    navigationBarTheme: const NavigationBarThemeData(indicatorColor: AppColors.tint),
  );
}
