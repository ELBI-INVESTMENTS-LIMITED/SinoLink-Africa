import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/logistics/earnings_screen.dart';
import 'package:sinolink/features/logistics/logistics_repository.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

Widget _app(Map<String, dynamic> data) => ProviderScope(
      overrides: [
        partnerEarningsProvider.overrideWith((ref) async => data),
        currenciesProvider.overrideWith((ref) async => [
              {'code': 'USD', 'name': 'US Dollar', 'minorUnit': 2},
            ]),
      ],
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const EarningsScreen()),
    );

void main() {
  testWidgets('shows what is waiting, what was paid, and each payout with its reference', (tester) async {
    await tester.pumpWidget(_app({
      'pending': {'USD': '20000'},
      'paid': {'USD': '5000'},
      'items': [
        {'id': 'a', 'orderRef': 'abcdef12', 'amountMinor': '20000', 'currency': 'USD', 'status': 'PENDING', 'reference': null, 'createdAt': '2026-11-01T10:00:00Z'},
        {'id': 'b', 'orderRef': '99887766', 'amountMinor': '5000', 'currency': 'USD', 'status': 'PAID', 'reference': 'MM-123', 'createdAt': '2026-10-20T10:00:00Z'},
      ],
    }));
    await tester.pumpAndSettle();
    expect(find.text('Earnings'), findsOneWidget);
    expect(find.textContaining('200.00'), findsWidgets);
    expect(find.textContaining('50.00'), findsWidgets);
    expect(find.text('Order abcdef12'), findsOneWidget);
    expect(find.text('Reference: MM-123'), findsOneWidget);
  });

  testWidgets('an empty list explains when freight appears', (tester) async {
    await tester.pumpWidget(_app({'pending': {}, 'paid': {}, 'items': []}));
    await tester.pumpAndSettle();
    expect(find.textContaining('No earnings yet'), findsOneWidget);
  });
}
