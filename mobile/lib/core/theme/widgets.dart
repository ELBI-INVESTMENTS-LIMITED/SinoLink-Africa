import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show TextInputFormatter;
import 'app_theme.dart';
import '../../l10n/app_localizations.dart';

/// The two interlocking rings from the design, drawn rather than shipped as an image so they stay sharp at any size.
class AppLogo extends StatelessWidget {
  const AppLogo({super.key, this.size = 34, this.ringOnLight = false});
  final double size;

  /// On a light background the white ring becomes jade.
  final bool ringOnLight;

  @override
  Widget build(BuildContext context) => Semantics(
        label: 'SinoLinkAfrica',
        child: CustomPaint(size: Size.square(size), painter: _RingsPainter(ringOnLight ? AppColors.primary : Colors.white)),
      );
}

class _RingsPainter extends CustomPainter {
  _RingsPainter(this.second);
  final Color second;

  @override
  void paint(Canvas canvas, Size size) {
    final k = size.width / 44; // the design is drawn on a 44 x 44 grid
    Paint ring(Color c) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4 * k
      ..color = c;
    canvas.drawCircle(Offset(16 * k, 22 * k), 11 * k, ring(AppColors.amber));
    canvas.drawCircle(Offset(28 * k, 22 * k), 11 * k, ring(second));
  }

  @override
  bool shouldRepaint(_RingsPainter old) => old.second != second;
}

/// Small uppercase section label.
class Eyebrow extends StatelessWidget {
  const Eyebrow(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text(text.toUpperCase(), style: Theme.of(context).textTheme.labelMedium?.copyWith(color: AppColors.primary, letterSpacing: 1.5, fontSize: 13)),
      );
}

/// White card with a hairline border and 16 radius; tappable when [onTap] is given.
class PCard extends StatelessWidget {
  const PCard({super.key, required this.child, this.onTap, this.borderColor = AppColors.border, this.borderWidth = 1, this.padding = const EdgeInsets.all(16)});
  final Widget child;
  final VoidCallback? onTap;
  final Color borderColor;
  final double borderWidth;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: borderColor, width: borderWidth));
    return Material(
      color: Colors.white,
      shape: shape,
      clipBehavior: Clip.antiAlias,
      child: InkWell(onTap: onTap, child: Padding(padding: padding, child: child)),
    );
  }
}

/// Deep navy panel for the figures and promises that matter most (escrow, totals, payouts).
class NavyCard extends StatelessWidget {
  const NavyCard({super.key, required this.child, this.padding = const EdgeInsets.all(18), this.onTap});
  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [AppColors.navy, AppColors.navyDeep]),
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(borderRadius: BorderRadius.circular(18), onTap: onTap, child: Padding(padding: padding, child: child)),
        ),
      );
}

/// A rounded coloured tile holding one icon, used to give lists and grids a colour of their own.
class IconTile extends StatelessWidget {
  const IconTile(this.icon, {super.key, this.bg = AppColors.tint, this.fg = AppColors.primary, this.size = 44});
  final IconData icon;
  final Color bg;
  final Color fg;
  final double size;

  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(size * 0.3)),
        child: Icon(icon, color: fg, size: size * 0.5),
      );
}

enum Tone { ok, info, warn, bad, mute }

/// Status as colour, dot and label together, never colour alone.
class StatusChip extends StatelessWidget {
  const StatusChip(this.label, this.tone, {super.key});
  final String label;
  final Tone tone;

  static (Color bg, Color fg, Color dot) _colors(Tone t) => switch (t) {
        Tone.ok => (AppColors.tint, AppColors.primaryDark, AppColors.primary),
        Tone.info => (AppColors.infoTint, AppColors.infoText, AppColors.info),
        Tone.warn => (AppColors.amberTint, AppColors.amberText, AppColors.amberDot),
        Tone.bad => (AppColors.errorTint, AppColors.errorText, AppColors.error),
        Tone.mute => (AppColors.neutralTint, AppColors.text2, const Color(0xFF6B7873)),
      };

  @override
  Widget build(BuildContext context) {
    final (bg, fg, dot) = _colors(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 8, height: 8, decoration: BoxDecoration(color: dot, shape: BoxShape.circle)),
        const SizedBox(width: 7),
        Flexible(child: Text(label, style: TextStyle(color: fg, fontSize: 13, fontWeight: FontWeight.w600, fontFamily: 'Inter'), overflow: TextOverflow.ellipsis)),
      ]),
    );
  }
}

/// Tinted message strip (success or information).
class Banner12 extends StatelessWidget {
  const Banner12(this.text, {super.key, this.tone = Tone.ok});
  final String text;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final (bg, fg, _) = StatusChip._colors(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
      child: Text(text, style: TextStyle(color: fg, fontSize: 14, fontWeight: FontWeight.w600, fontFamily: 'Inter')),
    );
  }
}

/// The design's form field: the label sits above the box, in 14 / 600, and the box is 48 dp tall with a 12 radius.
class LabeledField extends StatefulWidget {
  const LabeledField({
    super.key,
    required this.label,
    required this.controller,
    this.keyboardType,
    this.obscure = false,
    this.validator,
    this.helper,
    this.hint,
    this.autofillHints,
    this.onSubmitted,
    this.maxLength,
    this.maxLines = 1,
    this.textAlign = TextAlign.start,
    this.style,
    this.inputFormatters,
    this.autofocus = false,
    this.readOnly = false,
    this.onTap,
    this.suffixIcon,
  });
  final String label;
  final TextEditingController controller;
  final TextInputType? keyboardType;
  final bool obscure;
  final String? Function(String?)? validator;
  final String? helper;
  final String? hint;
  final Iterable<String>? autofillHints;
  final ValueChanged<String>? onSubmitted;
  final int? maxLength;
  final int maxLines;
  final TextAlign textAlign;
  final TextStyle? style;
  final List<TextInputFormatter>? inputFormatters;
  final bool autofocus;
  final bool readOnly;
  final VoidCallback? onTap;
  final Widget? suffixIcon;

  @override
  State<LabeledField> createState() => _LabeledFieldState();
}

class _LabeledFieldState extends State<LabeledField> {
  bool _hidden = true; // a password field starts hidden; the eye shows it

  @override
  Widget build(BuildContext context) {
    final w = widget;
    final l = AppLocalizations.of(context);
    final eye = w.obscure
        ? IconButton(
            tooltip: _hidden ? l.showPassword : l.hidePassword,
            icon: Icon(_hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined),
            onPressed: () => setState(() => _hidden = !_hidden),
          )
        : null;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(w.label, style: Theme.of(context).textTheme.labelMedium),
      const SizedBox(height: 6),
      TextFormField(
        controller: w.controller,
        keyboardType: w.keyboardType,
        obscureText: w.obscure && _hidden,
        validator: w.validator,
        autofillHints: w.autofillHints,
        onFieldSubmitted: w.onSubmitted,
        maxLength: w.maxLength,
        maxLines: w.maxLines,
        textAlign: w.textAlign,
        style: w.style,
        inputFormatters: w.inputFormatters,
        autofocus: w.autofocus,
        readOnly: w.readOnly,
        onTap: w.onTap,
        decoration: InputDecoration(hintText: w.hint, helperText: w.helper, suffixIcon: eye ?? w.suffixIcon),
      ),
    ]);
  }
}

/// A rounded choice (design `opt` / `opt-on`): 44 dp tall, jade tint when chosen.
class Pill extends StatelessWidget {
  const Pill({super.key, required this.label, required this.selected, required this.onTap});
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        selected: selected,
        child: Material(
          color: selected ? AppColors.tint : Colors.white,
          shape: StadiumBorder(side: BorderSide(color: selected ? AppColors.primary : AppColors.field, width: 1.5)),
          child: InkWell(
            customBorder: const StadiumBorder(),
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (selected) ...[const Icon(Icons.check, size: 18, color: AppColors.primaryDark), const SizedBox(width: 6)],
                  // Flexible: a long label (or a large text size) wraps inside the pill instead of overflowing it.
                  Flexible(child: Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Text(label, style: TextStyle(fontSize: 15, fontWeight: selected ? FontWeight.w600 : FontWeight.w500, color: selected ? AppColors.primaryDark : AppColors.text, fontFamily: 'Inter')))),
                ]),
              ),
            ),
          ),
        ),
      );
}

/// One choice from a list, shown as a dropdown (currencies, transport mode).
class PickDropdown<T> extends StatelessWidget {
  const PickDropdown({super.key, required this.label, required this.value, required this.items, required this.onChanged, this.enabled = true});
  final String label;
  final T? value;
  final List<(T, String)> items;
  final ValueChanged<T>? onChanged;
  final bool enabled;

  @override
  Widget build(BuildContext context) => DropdownButtonFormField<T>(
        key: ValueKey('${label}_$value'),
        initialValue: items.any((i) => i.$1 == value) ? value : null,
        isExpanded: true,
        decoration: InputDecoration(labelText: label),
        items: [for (final (v, text) in items) DropdownMenuItem<T>(value: v, child: Text(text, overflow: TextOverflow.ellipsis))],
        onChanged: enabled && onChanged != null ? (v) => v == null ? null : onChanged!(v) : null,
      );
}

/// Several choices from a list: tapping the field opens a checklist, and the field shows what is chosen.
class PickMulti<T> extends StatelessWidget {
  const PickMulti({super.key, required this.label, required this.values, required this.items, required this.onChanged, required this.doneLabel});
  final String label;
  final Set<T> values;
  final List<(T, String)> items;
  final ValueChanged<Set<T>> onChanged;
  final String doneLabel;

  @override
  Widget build(BuildContext context) {
    final chosen = [for (final (v, text) in items) if (values.contains(v)) text];
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: () async {
        final picked = Set<T>.of(values);
        final done = await showDialog<bool>(
          context: context,
          builder: (d) => StatefulBuilder(
            builder: (d, setD) => AlertDialog(
              title: Text(label),
              content: SingleChildScrollView(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  for (final (v, text) in items)
                    CheckboxListTile(
                      value: picked.contains(v),
                      title: Text(text),
                      onChanged: (on) => setD(() => on == true ? picked.add(v) : picked.remove(v)),
                    ),
                ]),
              ),
              actions: [FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(doneLabel))],
            ),
          ),
        );
        if (done == true) onChanged(picked);
      },
      child: InputDecorator(
        decoration: InputDecoration(labelText: label, suffixIcon: const Icon(Icons.arrow_drop_down)),
        child: Text(chosen.isEmpty ? ' ' : chosen.join(', ')),
      ),
    );
  }
}

/// "USD - US dollar" when the currency has a name, otherwise just the code.
String currencyLabel(Map<String, dynamic> c) => c['name'] is String && (c['name'] as String).isNotEmpty ? '${c['code']} - ${c['name']}' : '${c['code']}';
