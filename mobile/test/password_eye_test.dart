import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/theme/widgets.dart';
import 'package:sinolink/l10n/app_localizations.dart';

Widget _app(Widget child) => MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: Scaffold(body: child));

void main() {
  testWidgets('a password field is hidden at first, and the eye shows and hides it', (tester) async {
    final c = TextEditingController(text: 'secret-pass');
    await tester.pumpWidget(_app(LabeledField(label: 'Password', controller: c, obscure: true)));
    bool hidden() => tester.widget<EditableText>(find.byType(EditableText)).obscureText;
    expect(hidden(), isTrue);
    await tester.tap(find.byTooltip('Show password'));
    await tester.pump();
    expect(hidden(), isFalse);
    await tester.tap(find.byTooltip('Hide password'));
    await tester.pump();
    expect(hidden(), isTrue);
  });

  testWidgets('an ordinary field has no eye', (tester) async {
    await tester.pumpWidget(_app(LabeledField(label: 'Name', controller: TextEditingController())));
    expect(find.byTooltip('Show password'), findsNothing);
  });
}
