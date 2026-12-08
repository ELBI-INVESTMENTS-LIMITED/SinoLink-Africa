import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/core/theme/widgets.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/requests/request_list_screen.dart';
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

/// Answers from a table and remembers every call, in order.
class _Server extends Interceptor {
  _Server([this.status = const {}]);
  final Map<String, int> status; // "METHOD /path" -> status code to answer with
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    // The city list is a lookup, not something the buyer submits; no cities known here means a plain text box.
    if (options.method == 'GET' && options.path == '/cities') return handler.resolve(Response(requestOptions: options, statusCode: 200, data: <dynamic>[]));
    calls.add(options);
    final code = status['${options.method} ${options.path}'] ?? 200;
    final data = options.path.endsWith('/images/upload-url')
        ? {'key': 'requests/r1/x.png', 'upload': {'url': 'http://localhost/up', 'fields': <String, String>{}}}
        : options.path.endsWith('/images')
            ? {'id': 'img-${calls.length}'}
            : {'id': options.method == 'PUT' ? options.path.split('/').last : 'r1', 'status': 'OPEN'}; // a PUT answers with the id it updated
    final r = Response(requestOptions: options, statusCode: code, data: data);
    if (code >= 400) {
      handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
    } else {
      handler.resolve(r);
    }
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

List<Override> _data(Role role, [Dio? dio, Map<String, dynamic>? profile]) => [
      authProvider.overrideWith(() => _FakeAuth(role)),
      profileProvider.overrideWith((ref) async => profile), // no profile by default: the form starts empty
      categoriesProvider.overrideWith((ref) async => [
            {'id': 'c-light', 'nameEn': 'Lighting', 'nameZh': '照明', 'parentId': null},
            {'id': 'c-elec', 'nameEn': 'Electronics', 'nameZh': '电子', 'parentId': null},
          ]),
      countriesProvider.overrideWith((ref) async => [
            {'code': 'KE', 'name': 'Kenya', 'dialCode': '+254'},
            {'code': 'UG', 'name': 'Uganda', 'dialCode': '+256'},
          ]),
      currenciesProvider.overrideWith((ref) async => [
            {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2},
            {'code': 'USD', 'name': 'Dollar', 'minorUnit': 2},
          ]),
      if (dio != null) dioProvider.overrideWithValue(dio),
    ];

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 2600);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

/// Opens a drop-down by its label and chooses an option.
Future<void> _pick(WidgetTester tester, String label, String option) async {
  await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, label));
  await tester.pumpAndSettle();
  await tester.tap(find.text(option).last);
  await tester.pumpAndSettle();
}

Future<void> _next(WidgetTester tester) async {
  await tester.tap(find.byType(FilledButton).last);
  await tester.pumpAndSettle();
}

Future<void> _fillStep1(WidgetTester tester) async {
  final fields = find.byType(TextFormField);
  await tester.enterText(fields.at(0), 'LED solar lanterns');
  await tester.enterText(fields.at(1), 'Two hundred rechargeable lanterns with phone charging');
}

J _req(String id, String title, String status, {int quotes = 0, int qty = 200, String? city, String? country = 'UG', String? by}) =>
    {'id': id, 'title': title, 'status': status, 'quantity': qty, 'destinationCity': city, 'destinationCountry': country, 'requiredBy': by, '_count': {'quotations': quotes}};

void main() {
  group('request list rules', () {
    testWidgets('chips and meta lines follow the design', (tester) async {
      await tester.pumpWidget(_app(Builder(builder: (c) {
        final l = AppLocalizations.of(c);
        expect(requestChip(l, _req('1', 'a', 'OPEN', quotes: 3)), ('3 quotes', Tone.warn));
        expect(requestChip(l, _req('1', 'a', 'OPEN', quotes: 1)), ('1 quote', Tone.warn));
        expect(requestChip(l, _req('2', 'b', 'OPEN')), ('Sourcing', Tone.info));
        expect(requestChip(l, {..._req('2', 'b', 'OPEN'), 'stage': 'SUBMITTED'}), ('Submitted', Tone.info));
        expect(requestChip(l, {..._req('2', 'b', 'OPEN'), 'stage': 'SOURCING'}), ('Sourcing', Tone.info));
        expect(requestChip(l, _req('3', 'c', 'DRAFT')), ('Draft', Tone.mute));
        expect(requestChip(l, _req('4', 'd', 'ACCEPTED')), ('Accepted', Tone.ok));
        expect(requestChip(l, _req('5', 'e', 'EXPIRED')), ('Closed', Tone.mute));
        expect(requestChip(l, _req('6', 'f', 'CANCELLED')), ('Closed', Tone.mute));
        expect(requestMeta(l, _req('1', 'a', 'OPEN', quotes: 3, city: 'Kampala', by: '2026-11-30')), '200 units · Kampala · by 30 Nov');
        expect(requestMeta(l, _req('2', 'b', 'OPEN', qty: 100, city: 'Nairobi', country: 'KE')), '100 units · Nairobi · no quotes yet');
        expect(requestMeta(l, _req('3', 'c', 'DRAFT', qty: 1)), '1 unit · UG · Not submitted yet');
        expect(requestMeta(l, _req('3', 'c', 'DRAFT', qty: 1, city: '  ')), '1 unit · UG · Not submitted yet', reason: 'a blank city falls back to the country');
        return const SizedBox();
      }), const []));
    });

    test('open means draft or open, closed means everything that ended', () {
      expect(matchesFilter(_req('1', 'a', 'DRAFT'), RequestFilter.open), isTrue);
      expect(matchesFilter(_req('1', 'a', 'OPEN'), RequestFilter.open), isTrue);
      expect(matchesFilter(_req('1', 'a', 'ACCEPTED'), RequestFilter.open), isFalse);
      expect(matchesFilter(_req('1', 'a', 'EXPIRED'), RequestFilter.closed), isTrue);
      expect(matchesFilter(_req('1', 'a', 'DRAFT'), RequestFilter.closed), isFalse);
      expect(matchesFilter(_req('1', 'a', 'CANCELLED'), RequestFilter.all), isTrue);
    });

    testWidgets('shows cards, filters them, and confirms a submitted request', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const Scaffold(body: RequestListScreen()), [
        ..._data(Role.buyerIndividual),
        myRequestsProvider.overrideWith((ref) async => [_req('1', 'LED solar lanterns', 'OPEN', quotes: 3, city: 'Kampala'), _req('2', 'Old kettle', 'EXPIRED'), _req('3', 'Hair dryers', 'DRAFT', qty: 5)]),
        requestSubmittedBannerProvider.overrideWith((ref) => true),
      ]));
      await tester.pumpAndSettle();
      expect(find.textContaining('Request submitted.', findRichText: true), findsOneWidget);
      expect(find.text('LED solar lanterns'), findsOneWidget);
      expect(find.text('3 quotes'), findsOneWidget);
      expect(find.text('Old kettle'), findsOneWidget);

      await tester.tap(find.descendant(of: find.byType(Pill), matching: find.text('Closed')));
      await tester.pumpAndSettle();
      expect(find.text('Old kettle'), findsOneWidget);
      expect(find.text('LED solar lanterns'), findsNothing);
      expect(find.text('Hair dryers'), findsNothing);

      await tester.tap(find.descendant(of: find.byType(Pill), matching: find.text('Open')));
      await tester.pumpAndSettle();
      expect(find.text('Old kettle'), findsNothing);
      expect(find.text('Hair dryers'), findsOneWidget);
    });

    testWidgets('a buyer with no requests is invited to make the first', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const Scaffold(body: RequestListScreen()), [..._data(Role.buyerIndividual), myRequestsProvider.overrideWith((ref) async => [])]));
      await tester.pumpAndSettle();
      expect(find.text('No requests yet. Start your first one.'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'New request'), findsOneWidget);
    });
  });

  group('request form', () {
    testWidgets('has four steps with progress, and an individual buyer never sees the bulk fields', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerIndividual)));
      await tester.pumpAndSettle();
      expect(find.text('Step 1 of 4'), findsOneWidget);
      expect(find.text('What do you need?'), findsOneWidget);
      expect(find.widgetWithText(DropdownButtonFormField<String>, 'Category'), findsOneWidget, reason: 'categories are a drop-down');
      await _fillStep1(tester);
      await _next(tester);
      expect(find.text('Step 2 of 4'), findsOneWidget);
      expect(find.text('How many, and by when?'), findsOneWidget);
      expect(find.text('Needed by'), findsOneWidget);
      for (final t in ['Bulk order details', 'Target unit price', 'Preferred trade terms', 'Quality requirements', 'Packaging requirements']) {
        expect(find.text(t), findsNothing, reason: t);
      }
    });

    testWidgets('a business buyer sees the bulk order details on step two', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerBusiness)));
      await tester.pumpAndSettle();
      await _fillStep1(tester);
      await _next(tester);
      for (final t in ['Bulk order details', 'Target unit price', 'Preferred trade terms', 'Quality requirements', 'Packaging requirements', 'FOB']) {
        expect(find.text(t), findsOneWidget, reason: t);
      }
    });

    testWidgets('a preferred currency is already chosen on a new request (FR-PRF-09)', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerIndividual, null, {'displayName': 'Amina', 'preferredCurrency': 'USD'})));
      await tester.pumpAndSettle();
      await _fillStep1(tester);
      await _next(tester);
      await _next(tester);
      expect(find.text('Step 3 of 4'), findsOneWidget, reason: 'step two did not ask for a currency');
      expect(find.text('Choose a currency.'), findsNothing);
    });

    testWidgets('each step holds the buyer until what it needs is given', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerIndividual)));
      await tester.pumpAndSettle();
      await _next(tester);
      expect(find.text('Step 1 of 4'), findsOneWidget, reason: 'no product name yet');
      await _fillStep1(tester);
      await _next(tester);
      await _next(tester);
      expect(find.text('Step 2 of 4'), findsOneWidget, reason: 'no currency yet');
      expect(find.text('Choose a currency.'), findsOneWidget);
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Currency'));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('KES').last);
      await tester.pumpAndSettle();
      await _next(tester);
      expect(find.text('Step 3 of 4'), findsOneWidget);
      await _next(tester);
      expect(find.text('Step 3 of 4'), findsOneWidget, reason: 'no destination yet');
      expect(find.text('Choose where it should go.'), findsOneWidget);
    });

    Future<void> completeAsBusiness(WidgetTester tester) async {
      await _fillStep1(tester);
      await _pick(tester, 'Category', 'Electronics');
      await _next(tester);
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '500');
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Currency'));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('KES').last);
      await tester.pumpAndSettle();
      await tester.enterText(fields.at(1), '900000');
      await tester.enterText(fields.at(3), '1700');
      await tester.tap(find.text('FOB'));
      await tester.pump();
      await _next(tester);
      await _pick(tester, 'Deliver to', 'Uganda');
      await tester.enterText(find.byType(TextFormField).first, 'Kampala');
      await _next(tester);
    }

    testWidgets('submitting sends the draft, then publishes it, with only what the buyer gave', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerBusiness, Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await completeAsBusiness(tester);
      expect(find.text('Step 4 of 4'), findsOneWidget);
      expect(find.text('Review and submit'), findsOneWidget);
      expect(find.text('LED solar lanterns'), findsOneWidget);
      expect(find.text('Electronics'), findsOneWidget);
      expect(find.text('Kampala, Uganda'), findsOneWidget);
      expect([for (final c in server.calls) '${c.method} ${c.path}'], ['POST /requests'], reason: 'only a draft is stored by itself; nothing is published before the buyer submits');
      expect(find.textContaining('Draft saved automatically'), findsOneWidget);

      await _next(tester);
      expect([for (final c in server.calls) '${c.method} ${c.path}'], ['POST /requests', 'PUT /requests/r1', 'POST /requests/r1/publish'], reason: 'the draft is stored by itself on reaching the review step, then Submit updates and publishes it');
      final body = server.calls.first.data as Map;
      expect(body, {
        'title': 'LED solar lanterns',
        'description': 'Two hundred rechargeable lanterns with phone charging',
        'categoryId': 'c-elec',
        'quantity': 500,
        'targetBudgetMinor': '90000000',
        'currency': 'KES',
        'destinationCountry': 'UG',
        'destinationCity': 'Kampala',
        'targetUnitPriceMinor': '170000',
        'tradeTerms': 'FOB',
        'links': <String>[],
      });
    });

    testWidgets('saving as a draft stores the request without publishing it (FR-REQ-10)', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerBusiness, Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await completeAsBusiness(tester);
      await tester.tap(find.text('Save as draft'));
      await tester.pumpAndSettle();
      expect([for (final c in server.calls) '${c.method} ${c.path}'], ['POST /requests', 'PUT /requests/r1'], reason: 'stored by itself on the review step, then updated by Save as draft; never published');
    });

    testWidgets('a saved draft opens with what was typed, and saving updates that same draft', (tester) async {
      _phone(tester);
      final server = _Server();
      final draft = {
        'id': 'r9',
        'title': 'LED solar lanterns',
        'description': 'Two hundred rechargeable lanterns with phone charging',
        'quantity': 500,
        'targetBudgetMinor': '90000000',
        'currency': 'KES',
        'destinationCountry': 'UG',
        'destinationCity': 'Kampala',
        'links': [
          {'url': 'https://example.com/lantern'}
        ],
      };
      await tester.pumpWidget(_app(RequestWizardScreen(draft: draft), _data(Role.buyerIndividual, Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      expect(find.text('LED solar lanterns'), findsOneWidget);
      await _next(tester);
      expect(find.text('500'), findsOneWidget);
      expect(find.text('900000.00'), findsOneWidget, reason: 'the stored amount is shown in the currency\'s own decimals');
      await _next(tester);
      await _next(tester);
      expect(find.text('Step 4 of 4'), findsOneWidget);
      await tester.tap(find.text('Save as draft'));
      await tester.pumpAndSettle();
      expect([for (final c in server.calls) '${c.method} ${c.path}'], ['PUT /requests/r9', 'PUT /requests/r9'], reason: 'autosaved on the review step, then saved again; always the same draft');
      expect((server.calls.first.data as Map)['targetBudgetMinor'], '90000000');
    });

    testWidgets('a failed submit keeps everything and a retry updates the same draft', (tester) async {
      _phone(tester);
      final server = _Server({'POST /requests/r1/publish': 500});
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerBusiness, Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await completeAsBusiness(tester);
      await _next(tester);
      expect(find.textContaining('Could not submit the request. Your details are kept. Try again.'), findsOneWidget);
      expect(find.text('Step 4 of 4'), findsOneWidget);

      server.status.remove('POST /requests/r1/publish');
      await _next(tester);
      expect(server.to('POST', '/requests'), hasLength(1), reason: 'the draft was created once');
      expect(server.to('PUT', '/requests/r1'), hasLength(2), reason: 'the first submit and the retry both updated it');
      expect(server.to('POST', '/requests/r1/publish'), hasLength(2));
    });

    testWidgets('an amount that cannot be read stops the submit', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const RequestWizardScreen(), _data(Role.buyerIndividual, Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await _fillStep1(tester);
      await _next(tester);
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '5');
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Currency'));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('KES').last);
      await tester.pumpAndSettle();
      await tester.enterText(fields.at(1), 'abc');
      await _next(tester);
      await _pick(tester, 'Deliver to', 'Kenya');
      await _next(tester);
      await _next(tester);
      expect(find.text('Enter a valid amount.'), findsOneWidget);
      expect(server.calls, isEmpty);
    });

    testWidgets('leaving after typing asks first, and staying keeps the form', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(Builder(builder: (c) => Scaffold(body: TextButton(onPressed: () => Navigator.of(c).push(MaterialPageRoute(builder: (_) => const RequestWizardScreen())), child: const Text('open')))), _data(Role.buyerIndividual)));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await _fillStep1(tester);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.text('Leave this request?'), findsOneWidget);
      await tester.tap(find.text('Stay'));
      await tester.pumpAndSettle();
      expect(find.text('What do you need?'), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Leave'));
      await tester.pumpAndSettle();
      expect(find.text('What do you need?'), findsNothing);
    });
  });
}
