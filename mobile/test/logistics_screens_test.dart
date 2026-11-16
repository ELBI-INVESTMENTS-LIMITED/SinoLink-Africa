import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/chat/chat_socket.dart';
import 'package:sinolink/features/logistics/carrier_screen.dart';
import 'package:sinolink/features/logistics/jobs_screen.dart';
import 'package:sinolink/features/logistics/logistics_repository.dart';
import 'package:sinolink/features/logistics/logistics_request_screen.dart';
import 'package:sinolink/features/notifications/notifications_repository.dart';
import 'package:sinolink/features/orders/orders_repository.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/profile/profile_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/features/shell/role_shell.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

class _Server extends Interceptor {
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: <String, dynamic>{}));
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

class _FakeAuth extends AuthController {
  @override
  AuthState build() => const AuthState(role: Role.logistics, loading: false);
}

final _countries = [
  {'code': 'CN', 'name': 'China', 'dialCode': '+86'},
  {'code': 'KE', 'name': 'Kenya', 'dialCode': '+254'},
  {'code': 'UG', 'name': 'Uganda', 'dialCode': '+256'},
];

J _profile({List<String> lanes = const ['CN-KE']}) => {'displayName': 'Wanjiru', 'businessName': 'Mombasa Freight', 'countryCode': 'KE', 'locale': 'en', 'serviceLanes': lanes, 'transportModes': ['SEA'], 'contactPerson': 'Wanjiru', 'transitTimes': 'Sea 30 days'};

J _open({String id = 'r1', J? myQuote, String status = 'OPEN', String? mode}) => {
      'id': id,
      'originCountry': 'CN',
      'destinationCountry': 'KE',
      'mode': mode,
      'packages': 3,
      'weightKg': '12.50',
      'volumeCbm': null,
      'readyDate': '2026-11-15T00:00:00.000Z',
      'notes': 'Fragile lanterns',
      'status': status,
      'createdAt': '2026-10-30T10:00:00.000Z',
      'myQuote': myQuote,
    };

List<Override> _base(Dio dio) => [
      authProvider.overrideWith(() => _FakeAuth()),
      dioProvider.overrideWithValue(dio),
      countriesProvider.overrideWith((ref) async => _countries),
      currenciesProvider.overrideWith((ref) async => [
            {'code': 'USD', 'name': 'US dollar', 'minorUnit': 2},
            {'code': 'KES', 'name': 'Shilling', 'minorUnit': 2},
          ]),
      unreadCountProvider.overrideWith((ref) async => 0),
      chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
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

List<String> _tabs(WidgetTester tester) => [for (final d in tester.widgetList<NavigationDestination>(find.byType(NavigationDestination))) d.label];

void main() {
  group('logistics partner shell and requests (PA-12)', () {
    Widget shell({List<J> requests = const [], J? profile, Object? requestsError}) => _app(const RoleShell(role: Role.logistics), [
          ..._base(Dio()),
          profileProvider.overrideWith((ref) async => profile ?? _profile()),
          shipmentRequestsProvider.overrideWith((ref) async {
            if (requestsError != null) throw requestsError;
            return requests;
          }),
          jobsProvider.overrideWith((ref) async => []),
        ]);

    testWidgets('has Requests, Jobs and Me, and lists open requests on the partner\'s lanes', (tester) async {
      _phone(tester);
      await tester.pumpWidget(shell(requests: [
        _open(myQuote: {'amountMinor': '45000', 'currency': 'USD', 'transitDays': 12, 'note': null, 'status': 'SUBMITTED'}),
        _open(id: 'r2', mode: 'AIR'),
      ]));
      await tester.pumpAndSettle();
      expect(_tabs(tester), ['Requests', 'Jobs', 'Me']);
      expect(find.text('China → Kenya'), findsNWidgets(2));
      expect(find.textContaining('3 packages'), findsNWidgets(2));
      expect(find.text('Quote sent'), findsOneWidget, reason: 'only the request already quoted on');
    });

    testWidgets('a partner with no lanes is told to add them', (tester) async {
      _phone(tester);
      await tester.pumpWidget(shell(profile: _profile(lanes: const [])));
      await tester.pumpAndSettle();
      expect(find.text('Add the lanes you serve in your profile to see requests.'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Add lanes'), findsOneWidget);
    });

    testWidgets('an empty list says so', (tester) async {
      _phone(tester);
      await tester.pumpWidget(shell());
      await tester.pumpAndSettle();
      expect(find.text('No shipment requests on your lanes right now.'), findsOneWidget);
    });

    testWidgets('an unverified partner is told to get verified', (tester) async {
      _phone(tester);
      final denied = DioException(
        requestOptions: RequestOptions(path: '/logistics/requests'),
        response: Response(requestOptions: RequestOptions(path: '/logistics/requests'), statusCode: 403, data: {'error': {'code': 'KYC_REQUIRED'}}),
        type: DioExceptionType.badResponse,
      );
      await tester.pumpWidget(shell(requestsError: denied));
      await tester.pumpAndSettle();
      expect(find.text('Get verified before you quote on shipments.'), findsOneWidget);
    });

    testWidgets('the Me menu leaves out sourcing quotations and buyer chat', (tester) async {
      _phone(tester);
      await tester.pumpWidget(shell());
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Me')));
      await tester.pumpAndSettle();
      expect(find.text('My profile'), findsOneWidget);
      expect(find.text('Messages'), findsNothing);
    });
  });

  group('quoting on a shipment request', () {
    Widget screen(J request, _Server server) => _app(const LogisticsRequestScreen(id: 'r1'), [..._base(Dio()..interceptors.add(server)), shipmentRequestProvider('r1').overrideWith((ref) async => request)]);

    testWidgets('shows the route and cargo, and sends price, currency, days and note in minor units', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(screen(_open(), server));
      await tester.pumpAndSettle();
      expect(find.text('China → Kenya'), findsOneWidget);
      expect(find.text('Fragile lanterns'), findsOneWidget);
      expect(find.text('15 Nov 2026'), findsOneWidget);
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('USD').last);
      await tester.pumpAndSettle();
      // The form's labels sit above the boxes, so the fields are found by order: price, days, note.
      expect(find.text('Price'), findsOneWidget);
      await tester.enterText(find.byType(TextFormField).at(0), '450.50');
      await tester.enterText(find.byType(TextFormField).at(1), '12');
      await tester.enterText(find.byType(TextFormField).at(2), 'Weekly sailing');
      await tester.tap(find.widgetWithText(FilledButton, 'Send quote'));
      await tester.pumpAndSettle();
      final sent = server.to('POST', '/logistics/requests/r1/quote').single;
      expect(sent.data, {'amountMinor': '45050', 'currency': 'USD', 'transitDays': 12, 'note': 'Weekly sailing'});
      expect(sent.headers.keys.map((k) => k.toLowerCase()), contains('idempotency-key'));
    });

    testWidgets('validates the price and days before sending', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(screen(_open(), server));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Send quote'));
      await tester.pump();
      expect(find.text('Required'), findsWidgets);
      expect(server.calls, isEmpty);
    });

    testWidgets('an existing quote fills the form, can be updated or withdrawn', (tester) async {
      _phone(tester);
      final server = _Server();
      final mine = {'amountMinor': '45000', 'currency': 'USD', 'transitDays': 12, 'note': 'Weekly sailing', 'status': 'SUBMITTED'};
      await tester.pumpWidget(screen(_open(myQuote: mine), server));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextFormField, '450.00'), findsOneWidget, reason: 'the price comes back in major units');
      expect(find.widgetWithText(FilledButton, 'Update quote'), findsOneWidget);
      await tester.tap(find.widgetWithText(TextButton, 'Withdraw quote'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/logistics/requests/r1/quote/withdraw'), hasLength(1));
    });

    testWidgets('once chosen, the partner sees the outcome and no form', (tester) async {
      _phone(tester);
      final mine = {'amountMinor': '45000', 'currency': 'USD', 'transitDays': 12, 'note': null, 'status': 'ACCEPTED'};
      await tester.pumpWidget(screen(_open(myQuote: mine, status: 'ASSIGNED'), _Server()));
      await tester.pumpAndSettle();
      expect(find.text('You were chosen'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Send quote'), findsNothing);
      expect(find.textContaining('USD'), findsWidgets);
    });
  });

  group('jobs', () {
    final shipment = {
      'status': 'IN_TRANSIT',
      'carrier': 'Mombasa Freight',
      'mode': 'SEA',
      'trackingRef': 'MF-1',
      'packages': 3,
      'weightKg': '12.50',
      'volumeCbm': null,
      'etd': null,
      'eta': null,
      'events': [
        {'id': 'e1', 'status': 'SHIPPED', 'note': null, 'locationText': null, 'createdAt': '2026-11-01T08:00:00.000Z'},
        {'id': 'e2', 'status': 'IN_TRANSIT', 'note': 'Left Shenzhen', 'locationText': 'Shenzhen', 'createdAt': '2026-11-02T09:00:00.000Z'},
      ],
    };
    J job(String orderStatus, {J? ship}) => {
          ..._open(status: 'ASSIGNED'),
          'orderId': 'o1',
          'orderStatus': orderStatus,
          'deliverTo': {'recipient': 'Amina', 'line1': '14 Ngong Road', 'city': 'Nairobi', 'countryCode': 'KE'},
          'shipment': ship,
        };

    testWidgets('the list shows the assigned shipments with their status', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const JobsScreen(), [..._base(Dio()), jobsProvider.overrideWith((ref) async => [job('SHIPPED', ship: shipment)])]));
      await tester.pumpAndSettle();
      expect(find.text('China → Kenya'), findsOneWidget);
      expect(find.text('In transit'), findsOneWidget);
    });

    testWidgets('an empty list says nothing is assigned yet', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const JobsScreen(), [..._base(Dio()), jobsProvider.overrideWith((ref) async => [])]));
      await tester.pumpAndSettle();
      expect(find.text('No shipments assigned to you yet.'), findsOneWidget);
    });

    testWidgets('before the goods ship, the partner sees where they go and waits', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const JobScreen(orderId: 'o1'), [..._base(Dio()), jobProvider('o1').overrideWith((ref) async => job('PAID'))]));
      await tester.pumpAndSettle();
      expect(find.textContaining('14 Ngong Road'), findsOneWidget);
      expect(find.text('Waiting for the provider to hand over the goods and mark them shipped.'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Add tracking update'), findsNothing);
    });

    testWidgets('once shipped, the partner posts a tracking step as themselves', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const JobScreen(orderId: 'o1'), [..._base(Dio()..interceptors.add(server)), jobProvider('o1').overrideWith((ref) async => job('SHIPPED', ship: shipment))]));
      await tester.pumpAndSettle();
      expect(find.text('Left Shenzhen'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Add tracking update'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Customs / processing'));
      await tester.pump();
      await tester.enterText(find.widgetWithText(TextField, 'Location (optional)'), 'Mombasa');
      await tester.enterText(find.widgetWithText(TextField, 'Where is the parcel now?'), 'Held for inspection');
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Submit'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/logistics/jobs/o1/tracking').single.data, {'note': 'Held for inspection', 'status': 'CUSTOMS', 'location': 'Mombasa'});
    });
  });

  group('provider finds a carrier', () {
    Widget screen(J? request, _Server server, {String? address}) => _app(const CarrierScreen(orderId: 'o1'), [
          ..._base(Dio()..interceptors.add(server)),
          profileProvider.overrideWith((ref) async => {'displayName': 'Shenzhen Solar', 'countryCode': 'CN', 'locale': 'en'}),
          orderDetailProvider('o1').overrideWith((ref) async => {'id': 'o1', 'status': 'PAID', 'role': 'PROVIDER', 'shippingAddress': address == null ? null : {'countryCode': address}}),
          orderShipmentRequestProvider('o1').overrideWith((ref) async => request),
        ]);

    testWidgets('starts the form from the provider\'s country and the delivery address, and posts the request', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(screen(null, server, address: 'KE'));
      await tester.pumpAndSettle();
      expect(find.text('China'), findsOneWidget);
      expect(find.text('Kenya'), findsOneWidget);
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Transport'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Sea').last);
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextFormField, 'Packages'), '3');
      await tester.tap(find.widgetWithText(FilledButton, 'Post request'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/orders/o1/shipment-request').single.data, {'originCountry': 'CN', 'destinationCountry': 'KE', 'mode': 'SEA', 'packages': 3});
    });

    testWidgets('refuses a request from a country to itself', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(screen(null, server, address: 'CN'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Post request'));
      await tester.pump();
      expect(find.text('Required'), findsWidgets);
      expect(server.calls, isEmpty);
    });

    J requestWith(List<J> quotes, {String status = 'OPEN', String? chosen}) => {..._open(status: status), 'assignedQuoteId': chosen, 'quotes': quotes};
    final q1 = {'id': 'q1', 'partnerName': 'Mombasa Freight', 'amountMinor': '45000', 'currency': 'USD', 'transitDays': 12, 'note': 'Weekly sailing', 'status': 'SUBMITTED'};
    final q2 = {'id': 'q2', 'partnerName': 'Kampala Cargo', 'amountMinor': '52000', 'currency': 'USD', 'transitDays': 9, 'note': null, 'status': 'SUBMITTED'};

    testWidgets('waiting for quotes says so', (tester) async {
      _phone(tester);
      await tester.pumpWidget(screen(requestWith([]), _Server()));
      await tester.pumpAndSettle();
      expect(find.text('No quotes yet. Partners on this route will see your request.'), findsOneWidget);
    });

    testWidgets('lists the quotes and chooses one', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(screen(requestWith([q1, q2]), server));
      await tester.pumpAndSettle();
      expect(find.text('Mombasa Freight'), findsOneWidget);
      expect(find.text('Kampala Cargo'), findsOneWidget);
      expect(find.text('12 days'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Choose this partner').first);
      await tester.pumpAndSettle();
      final sent = server.to('POST', '/shipment-requests/r1/accept').single;
      expect(sent.data, {'quoteId': 'q1'});
      expect(sent.headers.keys.map((k) => k.toLowerCase()), contains('idempotency-key'));
    });

    testWidgets('once chosen, no more choosing, and the chosen partner is named', (tester) async {
      _phone(tester);
      await tester.pumpWidget(screen(requestWith([{...q1, 'status': 'ACCEPTED'}, {...q2, 'status': 'REJECTED'}], status: 'ASSIGNED', chosen: 'q1'), _Server()));
      await tester.pumpAndSettle();
      expect(find.text('Partner chosen'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Choose this partner'), findsNothing);
    });
  });

  group('logistics profile', () {
    testWidgets('lists the lanes and modes, and saves them with the contact and transit times', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const ProfileScreen(role: Role.logistics), [..._base(Dio()..interceptors.add(server)), profileProvider.overrideWith((ref) async => _profile())]));
      await tester.pumpAndSettle();
      expect(find.text('China → Kenya'), findsOneWidget);
      await tester.ensureVisible(find.text('How you move goods'));
      await tester.tap(find.text('How you move goods'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Air'));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.widgetWithText(FilledButton, 'Save'));
      await tester.tap(find.widgetWithText(FilledButton, 'Save'));
      await tester.pumpAndSettle();
      final body = server.to('PUT', '/profile').single.data as Map;
      expect(body['serviceLanes'], ['CN-KE']);
      expect((body['transportModes'] as List).toSet(), {'SEA', 'AIR'});
      expect(body['contactPerson'], 'Wanjiru');
      expect(body['transitTimes'], 'Sea 30 days');
    });

    testWidgets('a lane can be removed', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const ProfileScreen(role: Role.logistics), [..._base(Dio()..interceptors.add(server)), profileProvider.overrideWith((ref) async => _profile())]));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byType(InputChip));
      await tester.tap(find.byTooltip('Delete'));
      await tester.pump();
      await tester.ensureVisible(find.widgetWithText(FilledButton, 'Save'));
      await tester.tap(find.widgetWithText(FilledButton, 'Save'));
      await tester.pumpAndSettle();
      expect((server.to('PUT', '/profile').single.data as Map)['serviceLanes'], isEmpty);
    });
  });
}
