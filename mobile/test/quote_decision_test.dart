import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/requests/provider_profile_screen.dart';
import 'package:sinolink/features/requests/quote_actions.dart';
import 'package:sinolink/features/requests/quote_detail_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

class _FakeAuth extends AuthController {
  _FakeAuth(this.role);
  final Role role;
  @override
  AuthState build() => AuthState(role: role, loading: false);
}

class _Server extends Interceptor {
  _Server([this.status = const {}]);
  final Map<String, int> status;
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final key = '${options.method} ${options.path}';
    final code = status[key] ?? (options.method == 'GET' ? 500 : 200);
    final data = options.path.endsWith('/accept') ? {'id': 'o1'} : <String, dynamic>{};
    final r = Response(requestOptions: options, statusCode: code, data: data);
    if (code >= 400) {
      handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
    } else {
      handler.resolve(r);
    }
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

J _quote({String status = 'SUBMITTED', bool expired = false, J? change, String currency = 'KES', String? note}) => {
      'id': 'q1',
      'version': 2,
      'status': status,
      'providerId': 'p1',
      'providerName': 'Shenzhen Solar',
      'providerRating': {'stars': 4.8, 'count': 12},
      'currency': currency,
      'itemMinor': '1000000',
      'shippingMinor': '200000',
      'otherMinor': '50000',
      'feeMinor': '37500',
      'totalMinor': '1287500',
      'buyerCurrency': 'KES',
      'buyerTotalMinor': currency == 'KES' ? '1287500' : '16737500',
      'fxRate': currency == 'KES' ? null : '13.0000000000',
      'leadTimeDays': 14,
      'validUntil': DateTime.now().add(const Duration(days: 2, hours: 4, minutes: 30)).toUtc().toIso8601String(),
      'expired': expired,
      'note': note,
      'changeRequest': change,
    };

List<Override> _data(List<J> quotes, Dio dio) => [
      requestQuotationsProvider('r1').overrideWith((ref) async => quotes),
      currenciesProvider.overrideWith((ref) async => [
            {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2},
            {'code': 'CNY', 'name': 'Yuan', 'minorUnit': 2},
          ]),
      dioProvider.overrideWithValue(dio),
    ];

/// The detail screen is pushed on top of a page, as it is in the app, so leaving it can be observed.
Widget _app(List<Override> overrides, {bool canDecide = true}) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(
        theme: buildTheme(),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (c) => Scaffold(
            body: Center(child: TextButton(onPressed: () => Navigator.of(c).push(MaterialPageRoute(builder: (_) => QuoteDetailScreen(requestId: 'r1', quotationId: 'q1', canDecide: canDecide))), child: const Text('open'))),
          ),
        ),
      ),
    );

Future<void> _open(WidgetTester tester) async {
  tester.view.physicalSize = const Size(900, 3000);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('time left is shown as days and hours, then hours and minutes, then minutes', (tester) async {
    await tester.pumpWidget(MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Builder(builder: (c) {
        final l = AppLocalizations.of(c);
        expect(remainingText(l, const Duration(days: 2, hours: 4, minutes: 10)), '2 days 4 hours');
        expect(remainingText(l, const Duration(days: 1, hours: 1)), '1 day 1 hour');
        expect(remainingText(l, const Duration(hours: 5, minutes: 10)), '5 hours 10 minutes');
        expect(remainingText(l, const Duration(minutes: 20)), '20 minutes');
        expect(remainingText(l, const Duration(seconds: 10)), '1 minute');
        return const SizedBox();
      }),
    ));
  });

  group('quotation detail', () {
    testWidgets('shows who sent it, how long it is valid, every cost, and the three decisions', (tester) async {
      await tester.pumpWidget(_app(_data([_quote(note: 'Inspection included')], Dio())));
      await _open(tester);
      expect(find.text('Shenzhen Solar'), findsOneWidget);
      expect(find.text('Verified'), findsOneWidget);
      expect(find.textContaining('4.8 rating'), findsOneWidget);
      expect(find.textContaining('Valid for 2 days 4 hours'), findsOneWidget);
      for (final t in ['Items', 'Shipping', 'Other charges', 'Platform fee', 'Estimated total']) {
        expect(find.text(t), findsOneWidget, reason: t);
      }
      expect(find.textContaining('12,875'), findsOneWidget, reason: 'the total');
      expect(find.text('Inspection included'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Accept and pay'), findsOneWidget);
      expect(find.widgetWithText(OutlinedButton, 'Request changes'), findsOneWidget);
      expect(find.text('Reject this quotation'), findsOneWidget);
    });

    testWidgets('a quotation in another currency shows its own total and the buyer equivalent with the rate', (tester) async {
      await tester.pumpWidget(_app(_data([_quote(currency: 'CNY')], Dio())));
      await _open(tester);
      expect(find.textContaining('Estimated total (CNY)'), findsOneWidget);
      expect(find.text("Indicative, at today's rate"), findsOneWidget);
      expect(find.textContaining('167,375'), findsOneWidget);
      expect(find.text('13.0000000000'), findsOneWidget);
    });

    testWidgets('an open change request is shown, and a second one cannot be sent', (tester) async {
      await tester.pumpWidget(_app(_data([_quote(change: {'comment': 'Please include inspection', 'createdAt': '2026-10-26T08:00:00Z'})], Dio())));
      await _open(tester);
      expect(find.textContaining('You asked for changes: Please include inspection'), findsOneWidget);
      expect(find.textContaining('Waiting for the provider'), findsOneWidget);
      expect(tester.widget<OutlinedButton>(find.widgetWithText(OutlinedButton, 'Request changes')).onPressed, isNull);
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Accept and pay')).onPressed, isNotNull, reason: 'the buyer can still accept');
    });

    testWidgets('nothing can be decided on an expired or accepted quotation, or once the request has closed', (tester) async {
      Future<void> check(J q, {bool canDecide = true}) async {
        await tester.pumpWidget(_app(_data([q], Dio()), canDecide: canDecide));
        await _open(tester);
        expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Accept and pay')).onPressed, isNull);
        expect(tester.widget<OutlinedButton>(find.widgetWithText(OutlinedButton, 'Request changes')).onPressed, isNull);
        await tester.pumpWidget(const SizedBox());
      }

      await check(_quote(expired: true));
      await check(_quote(status: 'ACCEPTED'));
      await check(_quote(), canDecide: false);
    });

    testWidgets('asking for changes needs a comment, then sends it with the version that was read', (tester) async {
      final server = _Server();
      await tester.pumpWidget(_app(_data([_quote()], Dio()..interceptors.add(server))));
      await _open(tester);
      await tester.tap(find.widgetWithText(OutlinedButton, 'Request changes'));
      await tester.pumpAndSettle();
      expect(find.text('What should change?'), findsOneWidget);

      await tester.enterText(find.byType(TextFormField).last, 'x');
      await tester.tap(find.widgetWithText(FilledButton, 'Send request'));
      await tester.pump();
      expect(find.text('Say what you need, in at least 3 characters.'), findsOneWidget);
      expect(server.calls, isEmpty);

      await tester.enterText(find.byType(TextFormField).last, 'Please include a pre-shipment inspection.');
      await tester.tap(find.widgetWithText(FilledButton, 'Send request'));
      await tester.pumpAndSettle();
      final sent = server.to('POST', '/quotations/q1/request-changes').single;
      expect(sent.data, {'version': 2, 'comment': 'Please include a pre-shipment inspection.'});
      expect(sent.headers.keys.map((k) => k.toLowerCase()), contains('idempotency-key'));
      expect(find.text('We sent your request to Shenzhen Solar.'), findsOneWidget);
    });

    testWidgets('rejecting needs a comment and leaves the screen once the server has it', (tester) async {
      final server = _Server();
      await tester.pumpWidget(_app(_data([_quote()], Dio()..interceptors.add(server))));
      await _open(tester);
      await tester.tap(find.text('Reject this quotation'));
      await tester.pumpAndSettle();
      expect(find.text('Why are you rejecting it?'), findsOneWidget);
      expect(find.text('The provider will see your comment. This cannot be undone.'), findsOneWidget);
      await tester.enterText(find.byType(TextFormField).last, 'Lead time is too long for us.');
      await tester.tap(find.widgetWithText(FilledButton, 'Reject quotation'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/quotations/q1/reject').single.data, {'version': 2, 'comment': 'Lead time is too long for us.'});
      expect(find.text('Quotation'), findsNothing, reason: 'the quotation screen closed');
    });

    testWidgets('closing the comment box without sending sends nothing', (tester) async {
      final server = _Server();
      await tester.pumpWidget(_app(_data([_quote()], Dio()..interceptors.add(server))));
      await _open(tester);
      await tester.tap(find.text('Reject this quotation'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(server.calls, isEmpty);
      expect(find.text('Quotation'), findsOneWidget, reason: 'still on the quotation');
    });

    testWidgets('a rejection the server refuses keeps the buyer on the quotation and says so', (tester) async {
      final server = _Server({'POST /quotations/q1/reject': 409});
      await tester.pumpWidget(_app(_data([_quote()], Dio()..interceptors.add(server))));
      await _open(tester);
      await tester.tap(find.text('Reject this quotation'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField).last, 'Not what I wanted');
      await tester.tap(find.widgetWithText(FilledButton, 'Reject quotation'));
      await tester.pumpAndSettle();
      expect(find.text('Quotation'), findsOneWidget);
      expect(find.text('Could not save. Try again.'), findsOneWidget);
    });

    testWidgets('accepting asks first, then sends the version that was read', (tester) async {
      final server = _Server();
      await tester.pumpWidget(_app(_data([_quote()], Dio()..interceptors.add(server))));
      await _open(tester);
      await tester.tap(find.widgetWithText(FilledButton, 'Accept and pay'));
      await tester.pumpAndSettle();
      expect(find.text('Accept quotation'), findsOneWidget);
      expect(server.calls, isEmpty, reason: 'nothing is sent before the buyer confirms');
      await tester.tap(find.widgetWithText(FilledButton, 'Accept'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/quotations/q1/accept').single.data, {'version': 2});
    });

    testWidgets('declining the confirmation sends nothing', (tester) async {
      final server = _Server();
      await tester.pumpWidget(_app(_data([_quote()], Dio()..interceptors.add(server))));
      await _open(tester);
      await tester.tap(find.widgetWithText(FilledButton, 'Accept and pay'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(server.calls, isEmpty);
    });
  });

  group('provider profile', () {
    Widget screen(J profile, J reviews) => ProviderScope(
          overrides: [
            providerProfileProvider('p1').overrideWith((ref) async => profile),
            providerReviewsProvider('p1').overrideWith((ref) async => reviews),
          ],
          child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const ProviderProfileScreen(providerId: 'p1')),
        );

    testWidgets('shows status, rating, completed orders and what buyers said, and no private details', (tester) async {
      tester.view.physicalSize = const Size(900, 3000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(screen(
        {'id': 'p1', 'role': 'SUPPLIER', 'displayName': 'Li Wei', 'businessName': 'Shenzhen Brightway Trading', 'countryCode': 'CN', 'city': 'Shenzhen', 'languages': ['English', 'Chinese'], 'bio': 'Solar lighting since 2011', 'rating': {'stars': 4.8, 'count': 126}, 'completedOrders': 126, 'avatarUrl': null},
        {'summary': {'stars': 4.8, 'count': 126}, 'items': [{'id': 'r1', 'rating': 5, 'comment': 'Matched the sample, packed well.', 'createdAt': '2026-10-01T10:00:00Z', 'reviewer': 'Kampala buyer'}]},
      ));
      await tester.pumpAndSettle();
      expect(find.text('Shenzhen Brightway Trading'), findsOneWidget);
      expect(find.text('Verified · Supplier'), findsOneWidget);
      expect(find.textContaining('4.8 rating'), findsOneWidget);
      expect(find.textContaining('126 completed orders'), findsOneWidget);
      expect(find.text('Shenzhen, CN'), findsOneWidget);
      expect(find.text('Matched the sample, packed well.'), findsOneWidget);
      expect(find.textContaining('Kampala buyer'), findsOneWidget);
      expect(find.textContaining('@'), findsNothing);
    });

    testWidgets('a new provider says it has no rating or reviews yet', (tester) async {
      await tester.pumpWidget(screen(
        {'id': 'p1', 'role': 'AGENT', 'displayName': 'New Agent', 'countryCode': 'CN', 'languages': <String>[], 'rating': {'stars': null, 'count': 0}, 'completedOrders': 0},
        {'summary': {'stars': null, 'count': 0}, 'items': <J>[]},
      ));
      await tester.pumpAndSettle();
      expect(find.textContaining('No rating yet'), findsOneWidget);
      expect(find.text('No reviews yet.'), findsOneWidget);
    });
  });

  group('inviting a provider to a request (FR-REQ-06)', () {
    Future<_Server> open(WidgetTester tester, {Role viewer = Role.buyerIndividual, String providerRole = 'SUPPLIER', List<J> requests = const [], J? inviteReply}) async {
      tester.view.physicalSize = const Size(900, 3000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final server = _Server({'POST /requests/r1/invite': 200});
      await tester.pumpWidget(ProviderScope(
        overrides: [
          authProvider.overrideWith(() => _FakeAuth(viewer)),
          dioProvider.overrideWithValue(Dio()..interceptors.add(server)),
          myRequestsProvider.overrideWith((ref) async => requests),
          providerProfileProvider('p1').overrideWith((ref) async => {'id': 'p1', 'role': providerRole, 'displayName': 'Li Wei', 'countryCode': 'CN', 'languages': <String>[], 'completedOrders': 3}),
          providerReviewsProvider('p1').overrideWith((ref) async => {'items': <J>[]}),
        ],
        child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const ProviderProfileScreen(providerId: 'p1')),
      ));
      await tester.pumpAndSettle();
      return server;
    }

    testWidgets('a buyer picks one of their open requests, and only open ones are offered', (tester) async {
      final server = await open(tester, requests: [
        {'id': 'r1', 'title': 'LED panels', 'status': 'OPEN'},
        {'id': 'r2', 'title': 'A draft', 'status': 'DRAFT'},
      ]);
      await tester.tap(find.text('Invite to my request'));
      await tester.pumpAndSettle();
      expect(find.text('LED panels'), findsOneWidget);
      expect(find.text('A draft'), findsNothing);
      await tester.tap(find.text('LED panels'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/requests/r1/invite').single.data, {'providerId': 'p1'});
      expect(find.text('Invitation sent.'), findsOneWidget);
    });

    testWidgets('a buyer with no open request is told so and nothing is sent', (tester) async {
      final server = await open(tester, requests: [
        {'id': 'r2', 'title': 'A draft', 'status': 'DRAFT'},
      ]);
      await tester.tap(find.text('Invite to my request'));
      await tester.pumpAndSettle();
      expect(find.text('You have no open requests.'), findsOneWidget);
      expect(server.calls, isEmpty);
    });

    testWidgets('providers and logistics partners are not offered the button', (tester) async {
      await open(tester, viewer: Role.supplier);
      expect(find.text('Invite to my request'), findsNothing);
    });

    testWidgets('a logistics partner cannot be invited to a sourcing request', (tester) async {
      await open(tester, providerRole: 'LOGISTICS');
      expect(find.text('Invite to my request'), findsNothing);
    });
  });
}
