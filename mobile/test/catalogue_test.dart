import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/catalogue/catalogue_repository.dart';
import 'package:sinolink/features/catalogue/catalogue_screen.dart';
import 'package:sinolink/features/catalogue/listing_detail_screen.dart';
import 'package:sinolink/features/catalogue/listing_form_screen.dart';
import 'package:sinolink/features/catalogue/my_listings_screen.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/requests/request_wizard_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

class _FakeAuth extends AuthController {
  _FakeAuth(this.role);
  final Role role;
  @override
  AuthState build() => AuthState(role: role, loading: false);
}

/// Answers each "METHOD /path" with the given data (or an error status) and records every call.
class _Api extends Interceptor {
  _Api(this.routes);
  final Map<String, Object> routes; // value: response data, or an int status for an error with {'error': {'code': ...}}
  final calls = <RequestOptions>[];

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final r = routes['${options.method} ${options.path}'];
    if (r == null) {
      handler.reject(DioException(requestOptions: options, type: DioExceptionType.connectionError));
    } else if (r is (int, String)) {
      handler.reject(DioException(
        requestOptions: options,
        type: DioExceptionType.badResponse,
        response: Response(requestOptions: options, statusCode: r.$1, data: {'error': {'code': r.$2}}),
      ));
    } else {
      handler.resolve(Response(requestOptions: options, statusCode: 200, data: r));
    }
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

const _currencies = [
  {'code': 'USD', 'name': 'Dollar', 'minorUnit': 2},
  {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2},
];

List<Override> _base(Role role, _Api api) => [
      authProvider.overrideWith(() => _FakeAuth(role)),
      dioProvider.overrideWithValue(Dio()..interceptors.add(api)),
      currenciesProvider.overrideWith((ref) async => [for (final c in _currencies) Map<String, dynamic>.from(c)]),
      categoriesProvider.overrideWith((ref) async => [
            {'id': 'c1', 'nameEn': 'Lighting', 'nameZh': '照明', 'parentId': null},
            {'id': 'c2', 'nameEn': 'Phones', 'nameZh': '手机', 'parentId': null},
          ]),
    ];

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 3600);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

J _card(String id, String title, {String? from = '380', String supplier = 'Brightway'}) => {
      'id': id, 'title': title, 'categoryId': 'c1', 'currency': 'USD', 'minOrderQty': 50, 'availability': 'IN_STOCK',
      'priceFromMinor': from, 'coverUrl': null, 'supplierId': 's1', 'supplierName': supplier,
    };

J _detail() => {
      ..._card('l1', 'LED solar lantern'),
      'description': 'Rechargeable, 8 hours of light',
      'specifications': [{'name': 'Battery', 'value': '2000 mAh'}],
      'priceTiers': [{'minQty': 50, 'unitPriceMinor': '450'}, {'minQty': 500, 'unitPriceMinor': '380'}],
      'images': <J>[],
    };

J _mine(String id, String status, {String? reason, bool images = false}) => {
      'id': id, 'title': 'My lantern $id', 'description': 'Rechargeable, 8 hours of light', 'categoryId': 'c1', 'currency': 'USD', 'minOrderQty': 50,
      'availability': 'IN_STOCK', 'specifications': <J>[], 'priceTiers': [{'minQty': 50, 'unitPriceMinor': '450'}], 'status': status, 'decisionReason': reason,
      'images': images ? [{'id': 'i1', 'url': 'https://img/1.jpg'}] : <J>[],
    };

void main() {
  group('the catalogue is optional', () {
    test('listing statuses and who may edit them', () {
      expect([for (final s in ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'HIDDEN', 'REJECTED']) if (listingEditable(s)) s], ['DRAFT', 'HIDDEN']);
    });

    test('the app treats a failing status call as switched off', () async {
      final container = ProviderContainer(overrides: [authProvider.overrideWith(() => _FakeAuth(Role.buyerIndividual)), dioProvider.overrideWithValue(Dio()..interceptors.add(_Api({})))]);
      addTearDown(container.dispose);
      expect(await container.read(catalogueEnabledProvider.future), isFalse);
    });

    test('and reads the flag the server sends', () async {
      final container = ProviderContainer(overrides: [
        authProvider.overrideWith(() => _FakeAuth(Role.buyerIndividual)),
        dioProvider.overrideWithValue(Dio()..interceptors.add(_Api({'GET /catalogue/status': {'enabled': true}}))),
      ]);
      addTearDown(container.dispose);
      expect(await container.read(catalogueEnabledProvider.future), isTrue);
    });
  });

  group('browsing (FR-CAT-03)', () {
    testWidgets('shows each listing with its lowest price, minimum order and seller', (tester) async {
      _phone(tester);
      final api = _Api({'GET /catalogue': {'items': [_card('l1', 'LED solar lantern')], 'next_offset': null}});
      await tester.pumpWidget(_app(const CatalogueScreen(), _base(Role.buyerIndividual, api)));
      await tester.pumpAndSettle();
      expect(find.text('LED solar lantern'), findsOneWidget);
      expect(find.text('From USD 3.80'), findsOneWidget);
      expect(find.textContaining('Minimum order 50'), findsOneWidget);
      expect(find.text('Sold by Brightway'), findsOneWidget);
      expect(find.text('Show more'), findsNothing);
    });

    testWidgets('searching asks the server for that word, from the first page', (tester) async {
      _phone(tester);
      final api = _Api({'GET /catalogue': {'items': <J>[], 'next_offset': null}});
      await tester.pumpWidget(_app(const CatalogueScreen(), _base(Role.buyerIndividual, api)));
      await tester.pumpAndSettle();
      expect(find.text('No products found.'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'lantern');
      await tester.testTextInput.receiveAction(TextInputAction.search);
      await tester.pumpAndSettle();
      expect(api.to('GET', '/catalogue').last.queryParameters, {'q': 'lantern', 'offset': 0});
    });

    testWidgets('choosing a category filters by it', (tester) async {
      _phone(tester);
      final api = _Api({'GET /catalogue': {'items': <J>[], 'next_offset': null}});
      await tester.pumpWidget(_app(const CatalogueScreen(), _base(Role.buyerIndividual, api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Lighting'));
      await tester.pumpAndSettle();
      expect(api.to('GET', '/catalogue').last.queryParameters['categoryId'], 'c1');
    });

    testWidgets('offers more when the server says there is another page, and asks for it', (tester) async {
      _phone(tester);
      final api = _Api({'GET /catalogue': {'items': [_card('l1', 'LED solar lantern')], 'next_offset': 20}});
      await tester.pumpWidget(_app(const CatalogueScreen(), _base(Role.buyerIndividual, api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Show more'));
      await tester.pumpAndSettle();
      expect(api.to('GET', '/catalogue').last.queryParameters['offset'], 20);
    });
  });

  group('a listing (FR-CAT-04)', () {
    testWidgets('shows price tiers, specifications and the seller', (tester) async {
      _phone(tester);
      final api = _Api({'GET /catalogue/l1': _detail()});
      await tester.pumpWidget(_app(const ListingDetailScreen(listingId: 'l1'), _base(Role.buyerIndividual, api)));
      await tester.pumpAndSettle();
      expect(find.text('LED solar lantern'), findsOneWidget);
      expect(find.text('50+ units: USD 4.50'), findsOneWidget);
      expect(find.text('500+ units: USD 3.80'), findsOneWidget);
      expect(find.text('Battery'), findsOneWidget);
      expect(find.text('2000 mAh'), findsOneWidget);
      expect(find.text('Sold by Brightway'), findsOneWidget);
    });

    testWidgets('Start a request opens the form already filled in from the listing', (tester) async {
      _phone(tester);
      final api = _Api({'GET /catalogue/l1': _detail()});
      await tester.pumpWidget(_app(const ListingDetailScreen(listingId: 'l1'), _base(Role.buyerIndividual, api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Start a request'));
      await tester.pumpAndSettle();
      expect(find.byType(RequestWizardScreen), findsOneWidget);
      final fields = tester.widgetList<TextField>(find.byType(TextField)).map((f) => f.controller?.text).toList();
      expect(fields, contains('LED solar lantern'));
      expect(fields.any((t) => t != null && t.contains('LED solar lantern') && t.contains('Brightway') && t.length > 20), isTrue, reason: 'the description names the listing and seller');
    });
  });

  group('a supplier\'s listings (FR-CAT-01, FR-CAT-05)', () {
    testWidgets('lists each with its status, and the reason when it was refused', (tester) async {
      _phone(tester);
      final api = _Api({'GET /listings/mine': [_mine('a', 'DRAFT'), _mine('b', 'REJECTED', reason: 'Photos do not show the product'), _mine('c', 'PUBLISHED')]});
      await tester.pumpWidget(_app(const MyListingsScreen(), _base(Role.supplier, api)));
      await tester.pumpAndSettle();
      expect(find.text('Draft'), findsOneWidget);
      expect(find.text('Not approved'), findsOneWidget);
      expect(find.text('Published'), findsOneWidget);
      expect(find.text('Reason: Photos do not show the product'), findsOneWidget);
    });

    testWidgets('says so when there are none', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const MyListingsScreen(), _base(Role.supplier, _Api({'GET /listings/mine': <J>[]}))));
      await tester.pumpAndSettle();
      expect(find.text('You have no listings yet.'), findsOneWidget);
    });

    testWidgets('a draft can be saved, and the form sends what was typed', (tester) async {
      _phone(tester);
      final api = _Api({'PUT /listings/a': _mine('a', 'DRAFT')});
      await tester.pumpWidget(_app(ListingFormScreen(listing: _mine('a', 'DRAFT')), _base(Role.supplier, api)));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(OutlinedButton, 'Save'));
      await tester.pumpAndSettle();
      final sent = api.to('PUT', '/listings/a').single.data as Map;
      expect(sent['title'], 'My lantern a');
      expect(sent['minOrderQty'], 50);
      expect(sent['currency'], 'USD');
      expect(sent['priceTiers'], [{'minQty': 50, 'unitPriceMinor': '450'}], reason: 'the 4.50 shown is sent back as 450 minor units');
    });

    testWidgets('sending for review explains when a photograph is missing', (tester) async {
      _phone(tester);
      final api = _Api({'PUT /listings/a': _mine('a', 'DRAFT', images: false), 'POST /listings/a/submit': (422, 'LISTING_INCOMPLETE')});
      await tester.pumpWidget(_app(ListingFormScreen(listing: _mine('a', 'DRAFT', images: false)), _base(Role.supplier, api)));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Send for review'));
      await tester.pumpAndSettle();
      expect(find.text('Add at least one photograph first.'), findsOneWidget);
    });

    testWidgets('a published listing cannot be edited, only hidden', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(ListingFormScreen(listing: _mine('c', 'PUBLISHED')), _base(Role.supplier, _Api({}))));
      await tester.pumpAndSettle();
      expect(tester.widget<TextFormField>(find.widgetWithText(TextFormField, 'Product name')).enabled, isFalse);
      expect(find.widgetWithText(FilledButton, 'Send for review'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, 'Hide listing'), findsOneWidget);
    });

    testWidgets('a rejected listing offers to be edited again, with the reason shown', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(ListingFormScreen(listing: _mine('b', 'REJECTED', reason: 'Photos do not show the product')), _base(Role.supplier, _Api({}))));
      await tester.pumpAndSettle();
      expect(find.text('Reason: Photos do not show the product'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Edit again'), findsOneWidget);
    });
  });
}
