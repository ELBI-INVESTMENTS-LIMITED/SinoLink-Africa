import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/features/profile/city_field.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

// The profile city: a dropdown of the chosen country's cities, "Other city" for the rest, plain text when there is no list.
Widget _host(TextEditingController c, {String? country, Map<String, List<String>> lists = const {'UG': ['Kampala', 'Entebbe', 'Jinja']}}) {
  return ProviderScope(
    overrides: [citiesProvider.overrideWith((ref, code) async => lists[code] ?? <String>[])],
    child: MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(body: _Switcher(controller: c, initial: country)),
    ),
  );
}

/// Lets a test change the country the field is given, as the profile form does.
class _Switcher extends StatefulWidget {
  const _Switcher({required this.controller, required this.initial});
  final TextEditingController controller;
  final String? initial;
  @override
  State<_Switcher> createState() => _SwitcherState();
}

class _SwitcherState extends State<_Switcher> {
  late String? country = widget.initial;
  @override
  Widget build(BuildContext context) => Column(children: [
        TextButton(onPressed: () => setState(() => country = 'KE'), child: const Text('to-ke')),
        CityField(countryCode: country, controller: widget.controller),
      ]);
}

void main() {
  testWidgets('offers the cities of the country and writes the choice to the form', (tester) async {
    final c = TextEditingController();
    await tester.pumpWidget(_host(c, country: 'UG'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    expect(find.text('Kampala'), findsWidgets);
    expect(find.text('Entebbe'), findsOneWidget);
    expect(find.text('Other city'), findsOneWidget);
    await tester.tap(find.text('Entebbe').last);
    await tester.pumpAndSettle();
    expect(c.text, 'Entebbe');
  });

  testWidgets('"Other city" opens a text box for a city that is not listed', (tester) async {
    final c = TextEditingController();
    await tester.pumpWidget(_host(c, country: 'UG'));
    await tester.pumpAndSettle();
    expect(find.byType(TextFormField), findsNothing);
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Other city').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'Kabale');
    expect(c.text, 'Kabale');
  });

  testWidgets('a saved city that is not in the list is kept and shown in the box', (tester) async {
    final c = TextEditingController(text: 'Kabale');
    await tester.pumpWidget(_host(c, country: 'UG'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(TextFormField, 'Kabale'), findsOneWidget);
    expect(c.text, 'Kabale');
  });

  testWidgets('a saved city that is in the list is selected', (tester) async {
    final c = TextEditingController(text: 'Jinja');
    await tester.pumpWidget(_host(c, country: 'UG'));
    await tester.pumpAndSettle();
    expect(find.text('Jinja'), findsOneWidget);
    expect(find.byType(TextFormField), findsNothing);
  });

  testWidgets('with no country, or a country without a list, it is a plain text box', (tester) async {
    final c = TextEditingController();
    await tester.pumpWidget(_host(c));
    await tester.pumpAndSettle();
    expect(find.byType(TextFormField), findsOneWidget);
    expect(find.byType(DropdownButtonFormField<String>), findsNothing);
    await tester.tap(find.text('to-ke')); // Kenya has no list in this test
    await tester.pumpAndSettle();
    expect(find.byType(TextFormField), findsOneWidget);
  });

  testWidgets('choosing another country clears the city', (tester) async {
    final c = TextEditingController(text: 'Jinja');
    await tester.pumpWidget(_host(c, country: 'UG'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('to-ke'));
    await tester.pumpAndSettle();
    expect(c.text, '');
  });
}
