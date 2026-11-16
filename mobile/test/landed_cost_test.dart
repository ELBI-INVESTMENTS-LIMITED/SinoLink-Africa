import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/features/home/landed_cost_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

void main() {
  test('duty is charged on goods plus freight, and the total adds every part', () {
    final r = LandedCost.of(goods: 1000, freight: 200, other: 50, dutyPercent: 18);
    expect(r.dutyAmount, 216);
    expect(r.total, 1466);
  });

  testWidgets('the total follows what the buyer types', (tester) async {
    await tester.pumpWidget(MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const LandedCostScreen(currency: 'KES')));
    await tester.enterText(find.byType(TextField).at(0), '2500');
    await tester.enterText(find.byType(TextField).at(1), '500');
    await tester.pump();
    expect(find.text('KES 3,000.00'), findsOneWidget);
  });
}
