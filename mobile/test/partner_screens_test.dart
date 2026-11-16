import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/core/theme/widgets.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/kyc/kyc_screen.dart';
import 'package:sinolink/features/notifications/notifications_repository.dart';
import 'package:sinolink/features/orders/earnings_screen.dart';
import 'package:sinolink/features/orders/orders_repository.dart';
import 'package:sinolink/features/orders/orders_screen.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/profile/provider_menu_screen.dart';
import 'package:sinolink/features/profile/reputation_screen.dart';
import 'package:sinolink/features/profile/settings_screen.dart';
import 'package:sinolink/features/quotes/inbox_screen.dart';
import 'package:sinolink/features/quotes/quote_form_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

class _FakeAuth extends AuthController {
  _FakeAuth(this.role);
  final Role role;
  int signOuts = 0;
  @override
  AuthState build() => AuthState(role: role, loading: false);
  @override
  Future<void> signOut() async => signOuts++;
}

class _Server extends Interceptor {
  _Server([this.status = const {}, this.body = const {}]);
  final Map<String, int> status;
  final Map<String, dynamic> body; // "METHOD /path" -> response data
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final key = '${options.method} ${options.path}';
    final code = status[key] ?? (options.method == 'GET' ? 500 : 200);
    final r = Response(requestOptions: options, statusCode: code, data: body[key] ?? <String, dynamic>{});
    if (code >= 400) {
      handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
    } else {
      handler.resolve(r);
    }
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 3200);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

final _currencies = currenciesProvider.overrideWith((ref) async => [
      {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2},
      {'code': 'USD', 'name': 'Dollar', 'minorUnit': 2},
    ]);

J _inboxItem(String id, String title, {bool seen = false, int qty = 200, String? city, String country = 'UG', String? budget, String? by}) => {
      'id': 'rec-$id',
      'requestId': id,
      'viewedAt': seen ? '2026-10-25T10:00:00Z' : null,
      'request': {'id': id, 'title': title, 'quantity': qty, 'currency': 'KES', 'destinationCountry': country, 'destinationCity': city, 'targetBudgetMinor': budget, 'requiredBy': by},
    };

void main() {
  group('inbox rules', () {
    test('a request is new until the provider opens it', () {
      expect(isNewRequest(_inboxItem('a', 'A')), isTrue);
      expect(isNewRequest(_inboxItem('a', 'A', seen: true)), isFalse);
    });
    test('the New filter keeps only unopened requests', () {
      final items = [_inboxItem('a', 'A'), _inboxItem('b', 'B', seen: true), _inboxItem('c', 'C')];
      expect([for (final i in filterInbox(items, InboxFilter.unseen)) i['requestId']], ['a', 'c']);
      expect(filterInbox(items, InboxFilter.all), hasLength(3));
    });
    test('the buyer is placed by city, falling back to country', () {
      expect(buyerPlace({'destinationCity': 'Kampala', 'destinationCountry': 'UG'}), 'Kampala');
      expect(buyerPlace({'destinationCity': '  ', 'destinationCountry': 'UG'}), 'UG');
      expect(buyerPlace({'destinationCity': null, 'destinationCountry': 'KE'}), 'KE');
    });
  });

  group('inbox screen', () {
    List<Override> data(List<J> items, {int unread = 0}) => [
          inboxProvider.overrideWith((ref) async => items),
          unreadCountProvider.overrideWith((ref) async => unread),
          _currencies,
        ];

    testWidgets('leads with the role, the count of new requests, and the requests that fit the provider', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(Scaffold(body: InboxScreen(role: Role.supplier, onOpenNotifications: () {})), data([
        _inboxItem('a', 'LED solar lanterns', city: 'Kampala', budget: '1200', by: '2026-11-30'),
        _inboxItem('b', 'Phone power banks', seen: true, qty: 100, country: 'KE'),
      ], unread: 3)));
      await tester.pumpAndSettle();
      expect(find.text('SUPPLIER'), findsOneWidget);
      expect(find.text('Inbox'), findsOneWidget);
      expect(find.text('1 new request'), findsOneWidget);
      expect(find.text('LED solar lanterns'), findsOneWidget);
      expect(find.text('200 units · Buyer in Kampala · by 30 Nov'), findsOneWidget);
      expect(find.text('Target KES 12.00'), findsOneWidget);
      expect(find.text('100 units · Buyer in KE'), findsOneWidget);
      expect(find.text('New'), findsNWidgets(2), reason: 'the filter pill and the chip on the one unopened request');
      expect(find.text('3'), findsOneWidget, reason: 'unread notifications');
    });

    testWidgets('the New filter hides requests already opened', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(Scaffold(body: InboxScreen(role: Role.agent, onOpenNotifications: () {})), data([_inboxItem('a', 'Fresh one'), _inboxItem('b', 'Seen one', seen: true)])));
      await tester.pumpAndSettle();
      expect(find.text('SOURCING AGENT'), findsOneWidget);
      await tester.tap(find.descendant(of: find.byType(Pill), matching: find.text('New')));
      await tester.pumpAndSettle();
      expect(find.text('Fresh one'), findsOneWidget);
      expect(find.text('Seen one'), findsNothing);
    });

    testWidgets('an empty inbox says what will appear', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(Scaffold(body: InboxScreen(role: Role.supplier, onOpenNotifications: () {})), data([])));
      await tester.pumpAndSettle();
      expect(find.text('No requests yet. New requests that match you will appear here.'), findsOneWidget);
      expect(find.text('No new requests'), findsOneWidget);
    });
  });

  group('request detail', () {
    J request() => {
          'id': 'r1',
          'title': 'LED solar lanterns',
          'description': 'Two hundred rechargeable lanterns with phone charging',
          'quantity': 200,
          'currency': 'KES',
          'targetBudgetMinor': '1200',
          'destinationCountry': 'UG',
          'destinationCity': 'Kampala',
          'requiredBy': '2026-11-30T00:00:00.000Z',
          'tradeTerms': 'FOB',
          'qualityRequirements': 'ISO 9001',
          'links': [
            {'url': 'https://item.taobao.com/x'}
          ],
          'images': <J>[],
        };
    List<Override> data(Dio dio) => [inboxItemProvider('r1').overrideWith((ref) async => request()), _currencies, dioProvider.overrideWithValue(dio)];

    testWidgets('shows enough to decide: quantity, target, where, when, the bulk terms, and the link', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const InboxDetailScreen(requestId: 'r1'), data(Dio())));
      await tester.pumpAndSettle();
      expect(find.text('LED solar lanterns'), findsOneWidget);
      expect(find.text('200'), findsOneWidget);
      expect(find.text('KES 12.00'), findsOneWidget);
      expect(find.text('Kampala'), findsOneWidget, reason: 'once, in the card');
      expect(find.text('2026-11-30'), findsOneWidget, reason: 'once, in the card');
      expect(find.text('FOB'), findsOneWidget);
      expect(find.text('ISO 9001'), findsOneWidget);
      expect(find.text('https://item.taobao.com/x'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Make a quotation'), findsOneWidget);
    });

    testWidgets('declining asks first, then tells the server', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const InboxDetailScreen(requestId: 'r1'), data(Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Decline request'));
      await tester.tap(find.text('Decline request'));
      await tester.pumpAndSettle();
      expect(server.calls, isEmpty, reason: 'nothing before the provider confirms');
      await tester.tap(find.widgetWithText(FilledButton, 'Decline request'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/inbox/r1/decline'), hasLength(1));
    });

    testWidgets('making a quotation opens the builder', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const InboxDetailScreen(requestId: 'r1'), data(Dio())));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Make a quotation'));
      await tester.pumpAndSettle();
      expect(find.text('Quotation'), findsOneWidget);
      expect(find.text('Subtotal'), findsOneWidget);
    });
  });

  group('quotation builder', () {
    test('the subtotal adds the three amounts, or is unknown while one cannot be read', () {
      expect(quoteSubtotal(2, items: '100', shipping: '20.50', other: '0'), BigInt.from(12050));
      expect(quoteSubtotal(2, items: '100', shipping: 'abc', other: '0'), isNull);
      expect(quoteSubtotal(0, items: '100', shipping: '20', other: '5'), BigInt.from(125));
    });

    Widget builder(Dio dio) => _app(const QuoteFormScreen(request: {'id': 'r1', 'title': 'LED solar lanterns', 'currency': 'KES'}), [_currencies, dioProvider.overrideWithValue(dio), myQuotationsProvider.overrideWith((ref) async => [])]);

    testWidgets('the summary follows the typing', (tester) async {
      _phone(tester);
      await tester.pumpWidget(builder(Dio()));
      await tester.pumpAndSettle();
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '1000');
      await tester.enterText(fields.at(1), '250.50');
      await tester.pump();
      expect(find.text('KES 1,000.00'), findsNWidgets(1));
      expect(find.text('KES 1,250.50'), findsOneWidget);
    });

    testWidgets('sends the figures and the lead time, then confirms what the buyer pays', (tester) async {
      _phone(tester);
      final server = _Server({}, {'POST /inbox/r1/quotation': {'version': 1, 'subtotalMinor': '125050', 'feeMinor': '3752', 'totalMinor': '128802'}});
      await tester.pumpWidget(builder(Dio()..interceptors.add(server)));
      await tester.pumpAndSettle();
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '1000');
      await tester.enterText(fields.at(1), '250.50');
      await tester.enterText(fields.at(3), '14');
      await tester.ensureVisible(find.widgetWithText(FilledButton, 'Send quotation'));
      await tester.tap(find.widgetWithText(FilledButton, 'Send quotation'));
      await tester.pumpAndSettle();
      final sent = server.to('POST', '/inbox/r1/quotation').single;
      expect(sent.data['currency'], 'KES');
      expect(sent.data['itemMinor'], '100000');
      expect(sent.data['shippingMinor'], '25050');
      expect(sent.data['otherMinor'], '0');
      expect(sent.data['leadTimeDays'], 14);
      expect(sent.headers.keys.map((k) => k.toLowerCase()), contains('idempotency-key'));
      expect(find.text('Quotation sent'), findsOneWidget);
      expect(find.textContaining('KES 1,288.02'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'My quotations'), findsOneWidget);
    });

    testWidgets('a missing item price or lead time stops the send', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(builder(Dio()..interceptors.add(server)));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.widgetWithText(FilledButton, 'Send quotation'));
      await tester.tap(find.widgetWithText(FilledButton, 'Send quotation'));
      await tester.pump();
      expect(server.calls, isEmpty);
      expect(find.text('Enter a valid amount.'), findsOneWidget);
    });

    testWidgets('an exchange rate that is not available is explained', (tester) async {
      _phone(tester);
      final server = _Server({'POST /inbox/r1/quotation': 422}, {'POST /inbox/r1/quotation': {'error': {'code': 'FX_UNAVAILABLE'}}});
      await tester.pumpWidget(builder(Dio()..interceptors.add(server)));
      await tester.pumpAndSettle();
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), '1000');
      await tester.enterText(fields.at(3), '14');
      await tester.ensureVisible(find.widgetWithText(FilledButton, 'Send quotation'));
      await tester.tap(find.widgetWithText(FilledButton, 'Send quotation'));
      await tester.pumpAndSettle();
      expect(find.text('Quotation sent'), findsNothing);
      expect(find.byType(SnackBar), findsOneWidget);
    });
  });

  group('orders', () {
    testWidgets('what each side has to do next', (tester) async {
      await tester.pumpWidget(MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(builder: (c) {
          final l = AppLocalizations.of(c);
          expect(orderNextAction(l, buyer: false, status: 'PAID'), 'Ship this order');
          expect(orderNextAction(l, buyer: false, status: 'SHIPPED'), 'Add tracking or the delivery code');
          expect(orderNextAction(l, buyer: false, status: 'COMPLETED'), isNull);
          expect(orderNextAction(l, buyer: true, status: 'AWAITING_PAYMENT'), 'Payment needed');
          expect(orderNextAction(l, buyer: true, status: 'SHIPPED'), 'Confirm receipt');
          expect(orderNextAction(l, buyer: true, status: 'DELIVERED'), 'Confirm to release payment');
          expect(orderNextAction(l, buyer: true, status: 'PAID'), isNull);
          return const SizedBox();
        }),
      ));
    });

    testWidgets('each order shows its status, what to do next, and the amount', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const Scaffold(body: OrdersScreen()), [
        _currencies,
        orderSummaryProvider.overrideWith((ref) async => {'role': 'PROVIDER', 'orders': 2}),
        ordersProvider.overrideWith((ref) async => [
              {'id': 'abcdef12-1', 'title': '200 × LED solar lanterns', 'status': 'PAID', 'role': 'PROVIDER', 'buyerCurrency': 'KES', 'buyerTotalMinor': '1287500'},
              {'id': '99999999-2', 'title': 'Old kettle', 'status': 'COMPLETED', 'role': 'PROVIDER', 'buyerCurrency': 'KES', 'buyerTotalMinor': '50000'},
            ]),
      ]));
      await tester.pumpAndSettle();
      expect(find.text('200 × LED solar lanterns'), findsOneWidget);
      expect(find.text('Ship this order'), findsOneWidget, reason: 'only the paid order needs the provider');
      expect(find.text('#ABCDEF12'), findsOneWidget);
      expect(find.textContaining('12,875'), findsOneWidget);
      // The filter chip and the order's own status chip both say Completed.
      expect(find.text('Completed'), findsNWidgets(2));
    });
  });

  testWidgets('earnings show what is waiting, what was paid, the counts and the rating', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_app(const Scaffold(body: EarningsScreen()), [
      _currencies,
      orderSummaryProvider.overrideWith((ref) async => {'pending': {'USD': '38000'}, 'paid': {'USD': '12500', 'KES': '100000'}, 'completed': 7, 'open': 2, 'rating': {'stars': 4.6, 'count': 12}}),
    ]));
    await tester.pumpAndSettle();
    expect(find.text('Waiting to be paid out'), findsOneWidget);
    expect(find.text('USD 380.00'), findsOneWidget);
    expect(find.text('USD 125.00'), findsOneWidget);
    expect(find.text('KES 1,000.00'), findsOneWidget, reason: 'currencies are never added together');
    expect(find.text('7'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    expect(find.textContaining('4.6'), findsOneWidget);
  });

  group('me menu', () {
    List<Override> data(_FakeAuth auth, {String? business = 'Shenzhen Solar Co'}) => [
          authProvider.overrideWith(() => auth),
          profileProvider.overrideWith((ref) async => {'displayName': 'Li Wei', 'businessName': business, 'avatarUrl': null}),
        ];

    testWidgets('names who is signed in and offers every place a provider goes', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const Scaffold(body: ProviderMenuScreen(role: Role.supplier)), data(_FakeAuth(Role.supplier))));
      await tester.pumpAndSettle();
      expect(find.text('Shenzhen Solar Co'), findsOneWidget);
      expect(find.text('Supplier'), findsOneWidget);
      for (final t in ['My profile', 'Verification', 'My quotations', 'Messages', 'Notifications', 'Reputation', 'Settings']) {
        expect(find.text(t), findsOneWidget, reason: t);
      }
    });

    testWidgets('signing out is one tap away', (tester) async {
      _phone(tester);
      final auth = _FakeAuth(Role.agent);
      await tester.pumpWidget(_app(const Scaffold(body: ProviderMenuScreen(role: Role.agent)), data(auth)));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.widgetWithText(OutlinedButton, 'Sign out'));
      await tester.tap(find.widgetWithText(OutlinedButton, 'Sign out'));
      await tester.pump();
      expect(auth.signOuts, 1);
    });

    testWidgets('opens the quotations, with the buyer\'s comments', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const Scaffold(body: ProviderMenuScreen(role: Role.supplier)), [
        ...data(_FakeAuth(Role.supplier)),
        myQuotationsProvider.overrideWith((ref) async => []),
        _currencies,
      ]));
      await tester.pumpAndSettle();
      await tester.tap(find.text('My quotations'));
      await tester.pumpAndSettle();
      expect(find.text('You have not sent any quotations yet.'), findsOneWidget);
    });
  });

  group('reputation', () {
    Widget screen(J reviews) => _app(const ReputationScreen(), [
          meProvider.overrideWith((ref) async => {'id': 'p1'}),
          providerReviewsProvider('p1').overrideWith((ref) async => reviews),
        ]);

    testWidgets('shows the rating, the number of reviews, and what buyers wrote', (tester) async {
      _phone(tester);
      await tester.pumpWidget(screen({
        'summary': {'stars': 4.6, 'count': 12},
        'items': [
          {'id': 'a', 'rating': 5, 'comment': 'Fast and clear. Photos before shipping.', 'createdAt': '2026-10-01T10:00:00Z', 'reviewer': 'Kampala buyer'},
        ],
      }));
      await tester.pumpAndSettle();
      expect(find.text('4.6'), findsOneWidget);
      expect(find.text('12 reviews'), findsOneWidget);
      expect(find.text('Fast and clear. Photos before shipping.'), findsOneWidget);
      expect(find.textContaining('shown once you have 3 reviews'), findsOneWidget);
    });

    testWidgets('with too few reviews there is no rating yet', (tester) async {
      _phone(tester);
      await tester.pumpWidget(screen({'summary': {'stars': null, 'count': 1}, 'items': <J>[]}));
      await tester.pumpAndSettle();
      expect(find.text('—'), findsOneWidget);
      expect(find.text('1 review'), findsOneWidget);
      expect(find.text('No reviews yet.'), findsOneWidget);
    });
  });

  group('language', () {
    List<Override> data(Dio dio, {String locale = 'en'}) => [
          profileProvider.overrideWith((ref) async => {'displayName': 'Li Wei', 'businessName': 'Shenzhen Solar Co', 'countryCode': 'CN', 'city': 'Shenzhen', 'bio': null, 'languages': ['English', 'Chinese'], 'locale': locale}),
          meProvider.overrideWith((ref) async => {'sessionId': 's1'}),
          sessionsProvider.overrideWith((ref) async => []),
          dioProvider.overrideWithValue(dio),
        ];

    testWidgets('a provider can choose Chinese, and the whole profile is sent back with it', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const SettingsScreen(role: Role.supplier), data(Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Language'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('简体中文').last);
      await tester.pumpAndSettle();
      expect(server.to('PUT', '/profile').single.data, {'displayName': 'Li Wei', 'businessName': 'Shenzhen Solar Co', 'countryCode': 'CN', 'city': 'Shenzhen', 'languages': ['English', 'Chinese'], 'locale': 'zh'});
    });

    testWidgets('a buyer has English only', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const SettingsScreen(role: Role.buyerBusiness), data(Dio())));
      await tester.pumpAndSettle();
      expect(find.text('English'), findsOneWidget);
      expect(find.text('简体中文'), findsNothing);
    });
  });

  group('verification', () {
    test('status tones: waiting is news, action needed stands out', () {
      expect(statusTone('APPROVED'), Tone.ok);
      expect(statusTone('UNDER_REVIEW'), Tone.info);
      expect(statusTone('MORE_INFO_REQUESTED'), Tone.warn);
      expect(statusTone('REJECTED'), Tone.bad);
      expect(statusTone('NOT_STARTED'), Tone.mute);
    });

    testWidgets('each required document shows whether it was uploaded', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const KycScreen(), [
        kycCaseProvider.overrideWith((ref) async => {'status': 'MORE_INFO_REQUESTED', 'documents': [{'docType': 'ID_DOCUMENT', 'scanStatus': 'CLEAN'}, {'docType': 'BUSINESS_LICENCE', 'scanStatus': 'INFECTED'}]}),
        kycChecklistProvider.overrideWith((ref) async => [
              {'docType': 'ID_DOCUMENT', 'required': true},
              {'docType': 'BUSINESS_LICENCE', 'required': true},
              {'docType': 'TAX_CERT', 'required': false},
            ]),
      ]));
      await tester.pumpAndSettle();
      expect(find.text('ID DOCUMENT *'), findsOneWidget);
      expect(find.text('Uploaded'), findsOneWidget);
      expect(find.text('To do'), findsNothing);
      expect(find.byType(Banner12), findsOneWidget);
    });
  });

  group('verified buyers (FR-KYC-09)', () {
    testWidgets('a provider sees the Verified buyer mark on the request, but not on one from an unverified buyer', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(Scaffold(body: InboxScreen(role: Role.supplier, onOpenNotifications: () {})), [
        inboxProvider.overrideWith((ref) async => [
              {..._inboxItem('a', 'LED lanterns'), 'request': {..._inboxItem('a', 'LED lanterns')['request'] as J, 'buyerVerified': true}},
              {..._inboxItem('b', 'Power banks'), 'request': {..._inboxItem('b', 'Power banks')['request'] as J, 'buyerVerified': false}},
            ]),
        unreadCountProvider.overrideWith((ref) async => 0),
        _currencies,
      ]));
      await tester.pumpAndSettle();
      expect(find.text('Verified buyer'), findsOneWidget);
    });

    testWidgets('a buyer sees verification described as optional', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const KycScreen(), [
        authProvider.overrideWith(() => _FakeAuth(Role.buyerBusiness)),
        kycCaseProvider.overrideWith((ref) async => {'status': 'NOT_STARTED', 'documents': <J>[]}),
        kycChecklistProvider.overrideWith((ref) async => [
              {'docType': 'business_registration', 'required': true},
            ]),
      ]));
      await tester.pumpAndSettle();
      expect(find.text('Optional. Verify yourself so providers know you are genuine.'), findsOneWidget);
    });

    testWidgets('an approved buyer is told providers can see it, with no talk of receiving requests', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const KycScreen(), [
        authProvider.overrideWith(() => _FakeAuth(Role.buyerBusiness)),
        kycCaseProvider.overrideWith((ref) async => {'status': 'APPROVED', 'documents': <J>[]}),
        kycChecklistProvider.overrideWith((ref) async => <J>[]),
      ]));
      await tester.pumpAndSettle();
      expect(find.text('Approved. Providers can see that you are a verified buyer.'), findsOneWidget);
      expect(find.textContaining('receive requests'), findsNothing);
    });

    testWidgets('a provider keeps the original wording', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const KycScreen(), [
        authProvider.overrideWith(() => _FakeAuth(Role.supplier)),
        kycCaseProvider.overrideWith((ref) async => {'status': 'APPROVED', 'documents': <J>[]}),
        kycChecklistProvider.overrideWith((ref) async => <J>[]),
      ]));
      await tester.pumpAndSettle();
      expect(find.text('Approved. You can now receive requests.'), findsOneWidget);
    });
  });
}
