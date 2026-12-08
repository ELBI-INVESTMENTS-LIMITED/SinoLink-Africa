import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../l10n/app_localizations.dart';
import 'profile_repository.dart';

const _other = '\u0000other';

/// The city on a profile: a dropdown of the cities known for the chosen country, with "Other city" for anything not
/// listed, which opens a text box. With no country yet, or a country that has no list, it is a plain text box.
/// The chosen name is written to [controller], which is what the form sends, so a profile still stores a plain string.
class CityField extends ConsumerStatefulWidget {
  const CityField({super.key, required this.countryCode, required this.controller, this.label});
  final String? countryCode;
  final String? label; // defaults to "City"
  final TextEditingController controller;

  @override
  ConsumerState<CityField> createState() => _CityFieldState();
}

class _CityFieldState extends ConsumerState<CityField> {
  bool _typing = false; // "Other city" was chosen

  @override
  void didUpdateWidget(CityField old) {
    super.didUpdateWidget(old);
    // A city belongs to a country: choosing another country clears it. (The first time a country appears, while a
    // saved profile loads, nothing is cleared.)
    if (old.countryCode != null && old.countryCode != widget.countryCode) {
      widget.controller.clear();
      _typing = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final code = widget.countryCode;
    final cities = code == null ? const <String>[] : ref.watch(citiesProvider(code)).valueOrNull ?? const <String>[];
    if (cities.isEmpty) {
      return TextFormField(controller: widget.controller, maxLength: 80, decoration: InputDecoration(labelText: widget.label ?? l.city, counterText: ''));
    }
    final current = widget.controller.text.trim();
    final listed = cities.contains(current);
    // A saved city that is not in the list is shown as "Other" with its name in the box, so nothing is lost.
    final typing = _typing || (current.isNotEmpty && !listed);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        DropdownButtonFormField<String>(
          key: ValueKey('city-$code-$typing'),
          initialValue: typing ? _other : (listed ? current : null),
          isExpanded: true,
          decoration: InputDecoration(labelText: widget.label ?? l.city),
          items: [
            for (final c in cities) DropdownMenuItem(value: c, child: Text(c)),
            DropdownMenuItem(value: _other, child: Text(l.cityOther)),
          ],
          onChanged: (v) {
            if (v == null) return;
            if (v == _other) {
              widget.controller.clear();
              setState(() => _typing = true);
            } else {
              widget.controller.text = v;
              setState(() => _typing = false);
            }
          },
        ),
        if (typing) ...[
          const SizedBox(height: 12),
          TextFormField(controller: widget.controller, maxLength: 80, decoration: InputDecoration(labelText: l.cityOther, counterText: '')),
        ],
      ],
    );
  }
}
