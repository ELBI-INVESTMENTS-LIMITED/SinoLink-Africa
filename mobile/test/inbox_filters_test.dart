import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/core/theme/widgets.dart';
import 'package:sinolink/features/notifications/notifications_repository.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/quotes/inbox_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

Map<String, dynamic> _item(String id, String title) => {
      'requestId': id,
      'viewedAt': null,
      'request': {'id': id, 'title': title, 'quantity': 200, 'currency': 'KES', 'destinationCountry': 'UG', 'destinationCity': 'Kampala', 'targetBudgetMinor': null, 'requiredBy': null, 'buyerVerified': false},
    };

void main() {
  void phone(WidgetTester tester) {
    tester.view.physicalSize = const Size(900, 3000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
  }

  List<Override> overrides(List<Map<String, dynamic>> items) => [
        inboxProvider.overrideWith((ref) async => items),
        unreadCountProvider.overrideWith((ref) async => 0),
        currenciesProvider.overrideWith((ref) async => []),
        categoriesProvider.overrideWith((ref) async => [
              {'id': 'c1', 'nameEn': 'Lighting', 'nameZh': '照明', 'parentId': null},
              {'id': 'c2', 'nameEn': 'Electronics', 'nameZh': '电子', 'parentId': null},
            ]),
        countriesProvider.overrideWith((ref) async => [
              {'code': 'UG', 'name': 'Uganda'},
              {'code': 'KE', 'name': 'Kenya'},
            ]),
      ];

  group('inbox filters (FR-REQ-09)', () {
    test('no filters sends nothing extra; each chosen filter becomes a query value', () {
      expect(const InboxFilters().isEmpty, isTrue);
      expect(const InboxFilters().toQuery(), isEmpty);
      const f = InboxFilters(categoryId: 'c1', destination: 'UG', minQuantity: 100, maxAgeDays: 7);
      expect(f.count, 4);
      expect(f.toQuery(), {'categoryId': 'c1', 'destination': 'UG', 'minQuantity': 100, 'maxAgeDays': 7});
    });

    testWidgets('the Filters pill opens the options, and Apply stores the choices', (tester) async {
      phone(tester);
      final container = ProviderContainer(overrides: overrides([_item('a', 'LED lanterns')]));
      addTearDown(container.dispose);
      await tester.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: Scaffold(body: InboxScreen(role: Role.supplier, onOpenNotifications: () {})))));
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: find.byType(Pill), matching: find.text('Filters')));
      await tester.pumpAndSettle();
      expect(find.text('Destination country'), findsOneWidget);
      await tester.tap(find.byType(DropdownButtonFormField<String>).last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Kenya').last);
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Apply'));
      await tester.pumpAndSettle();
      expect(container.read(inboxFiltersProvider).destination, 'KE');
      expect(find.text('Filters (1)'), findsOneWidget);
    });

    testWidgets('when filters hide everything, the inbox says so instead of showing the empty-inbox text', (tester) async {
      phone(tester);
      final container = ProviderContainer(overrides: overrides([]));
      addTearDown(container.dispose);
      container.read(inboxFiltersProvider.notifier).state = const InboxFilters(destination: 'KE');
      await tester.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: Scaffold(body: InboxScreen(role: Role.supplier, onOpenNotifications: () {})))));
      await tester.pumpAndSettle();
      expect(find.text('No requests match these filters.'), findsOneWidget);
      expect(find.text('Filters (1)'), findsOneWidget);
    });
  });
}
