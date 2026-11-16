import 'package:flutter/material.dart';

/// Tokens from the approved design system (board 04): Jade for trust and action, Saffron for attention, Lake for
/// progress, Signal for errors. Text colours were checked for contrast in the design.
class AppColors {
  static const primary = Color(0xFF0B5D4B); // Jade 700
  static const primaryDark = Color(0xFF084437);
  static const dark = Color(0xFF0A3B31); // Jade 900: headers and dark surfaces
  static const tint = Color(0xFFE1F0EA); // Jade 100: selected, success tint
  static const text = Color(0xFF10211C); // Ink
  static const text2 = Color(0xFF3E4A45);
  static const muted = Color(0xFF5B6B65);
  static const border = Color(0xFFDDE3DF); // Line
  static const field = Color(0xFF8A9892); // input outline
  static const surface = Color(0xFFF4F6F3); // Ground: app background
  static const neutralTint = Color(0xFFE9ECEA);
  static const amber = Color(0xFFF2A900); // Saffron 500
  static const amberTint = Color(0xFFFFF1CC);
  static const amberText = Color(0xFF6B4700);
  static const amberDot = Color(0xFFB87A00);
  static const error = Color(0xFFB3261E); // Signal 600
  static const errorTint = Color(0xFFFBE6E4);
  static const errorText = Color(0xFF7A1812);
  static const info = Color(0xFF1B5FA8); // Lake 600
  static const infoTint = Color(0xFFE3EEF9);
  static const infoText = Color(0xFF123F6E);
  static const onDarkMuted = Color(0xFFBFD9D0);
  // Navy and orange from the approved screens: hero cards, money, and the one big action.
  static const navy = Color(0xFF0F294A);
  static const navyDeep = Color(0xFF00142F);
  static const onNavyMuted = Color(0xFFB0C8F1);
  static const orange = Color(0xFFFE932C);
  static const orangeText = Color(0xFF904D00);
  static const orangeTint = Color(0xFFFFE8D1);
  static const violetTint = Color(0xFFEDE7FB);
  static const violet = Color(0xFF5B3FB5);
  static const roseTint = Color(0xFFFCE4EC);
  static const rose = Color(0xFFC2185B);
}

const _display = 'Inter';
const _text = 'Inter';
const monoFamily = 'JetBrainsMono';

/// Headings use the display face, which is a variable font: the weight is set explicitly on both the style and the axis.
TextStyle displayStyle(double size, {Color color = AppColors.text, double? height, double letterSpacing = -0.01}) => TextStyle(
      fontFamily: _display,
      fontWeight: FontWeight.w700,
      fontVariations: const [FontVariation('wght', 700)],
      fontSize: size,
      height: height,
      letterSpacing: size * letterSpacing,
      color: color,
    );

/// Amounts and identifiers are set in the mono face (design: "Mono: amounts and IDs").
TextStyle monoStyle({double size = 14, Color color = AppColors.text, FontWeight weight = FontWeight.w500}) =>
    TextStyle(fontFamily: monoFamily, fontWeight: weight, fontVariations: [FontVariation('wght', weight.value.toDouble())], fontSize: size, color: color);

TextStyle _body(double size, FontWeight w, {Color color = AppColors.text}) =>
    TextStyle(fontFamily: _text, fontWeight: w, fontVariations: [FontVariation('wght', w.value.toDouble())], fontSize: size, color: color, height: 1.4);

TextTheme _textTheme() => TextTheme(
      displayLarge: displayStyle(40),
      displayMedium: displayStyle(32),
      displaySmall: displayStyle(26),
      headlineLarge: displayStyle(26),
      headlineMedium: displayStyle(24),
      headlineSmall: displayStyle(20),
      titleLarge: displayStyle(20),
      titleMedium: _body(18, FontWeight.w600),
      titleSmall: _body(16, FontWeight.w600),
      bodyLarge: _body(16, FontWeight.w400),
      bodyMedium: _body(16, FontWeight.w400),
      bodySmall: _body(14, FontWeight.w400, color: AppColors.muted),
      labelLarge: _body(16, FontWeight.w600),
      labelMedium: _body(14, FontWeight.w600),
      labelSmall: _body(12, FontWeight.w500),
    );

ThemeData buildTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: AppColors.primary).copyWith(
    primary: AppColors.primary,
    onPrimary: Colors.white,
    primaryContainer: AppColors.tint,
    onPrimaryContainer: AppColors.primaryDark,
    secondary: AppColors.amber,
    onSecondary: AppColors.text,
    error: AppColors.error,
    surface: Colors.white,
    onSurface: AppColors.text,
    onSurfaceVariant: AppColors.muted,
    outline: AppColors.field,
    outlineVariant: AppColors.border,
    surfaceContainerLow: AppColors.surface,
  );
  final shape12 = RoundedRectangleBorder(borderRadius: BorderRadius.circular(12));
  OutlineInputBorder outline(Color c, double w) => OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: c, width: w));
  final text = _textTheme();

  return ThemeData(
    useMaterial3: true,
    fontFamily: _text,
    colorScheme: scheme,
    textTheme: text,
    scaffoldBackgroundColor: AppColors.surface,
    dividerColor: AppColors.border,
    // White header with a hairline, a display-face title and a 48 dp icon button, as in the prototypes.
    appBarTheme: AppBarTheme(
      backgroundColor: Colors.white,
      foregroundColor: AppColors.text,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: displayStyle(20),
      shape: const Border(bottom: BorderSide(color: AppColors.border)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
      border: outline(AppColors.field, 1.5),
      enabledBorder: outline(AppColors.field, 1.5),
      focusedBorder: outline(AppColors.primary, 2),
      errorBorder: outline(AppColors.error, 1.5),
      focusedErrorBorder: outline(AppColors.error, 2),
      labelStyle: _body(16, FontWeight.w400, color: AppColors.muted),
      floatingLabelStyle: _body(14, FontWeight.w600, color: AppColors.primary),
      helperStyle: _body(14, FontWeight.w400, color: AppColors.muted),
      errorStyle: _body(14, FontWeight.w600, color: AppColors.error),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(48),
        shape: shape12,
        textStyle: _body(16, FontWeight.w600),
        disabledBackgroundColor: AppColors.neutralTint,
        disabledForegroundColor: AppColors.muted,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(48),
        shape: shape12,
        foregroundColor: AppColors.primary,
        side: const BorderSide(color: AppColors.primary, width: 2),
        textStyle: _body(16, FontWeight.w600),
      ),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(minimumSize: const Size(48, 48), shape: shape12, textStyle: _body(16, FontWeight.w600))),
    iconButtonTheme: IconButtonThemeData(style: IconButton.styleFrom(minimumSize: const Size(48, 48), shape: shape12)),
    cardTheme: CardThemeData(
      color: Colors.white,
      elevation: 0,
      margin: EdgeInsets.zero,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: AppColors.border)),
    ),
    chipTheme: ChipThemeData(
      shape: const StadiumBorder(),
      side: const BorderSide(color: AppColors.field, width: 1.5),
      labelStyle: _body(15, FontWeight.w500),
      selectedColor: AppColors.tint,
      backgroundColor: Colors.white,
      checkmarkColor: AppColors.primaryDark,
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      titleTextStyle: displayStyle(20),
    ),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: shape12, backgroundColor: AppColors.dark),
    listTileTheme: ListTileThemeData(shape: shape12, minVerticalPadding: 8),
    // Bottom navigation: 60 dp tall targets, a jade-tint pill behind the selected destination.
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      indicatorColor: AppColors.tint,
      indicatorShape: shape12,
      height: 68,
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => _body(12, s.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500, color: s.contains(WidgetState.selected) ? AppColors.primaryDark : AppColors.text2),
      ),
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(size: 24, color: s.contains(WidgetState.selected) ? AppColors.primaryDark : AppColors.text2)),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: AppColors.primary),
    checkboxTheme: CheckboxThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)), side: const BorderSide(color: AppColors.field, width: 1.5)),
  );
}
