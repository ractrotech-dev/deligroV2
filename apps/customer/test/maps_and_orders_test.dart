// The delivery-area map, the road on the tracking map, and the past orders list
// (owner, 2026-12-22). No network.

import 'package:deligro_customer/core/api.dart';
import 'package:deligro_customer/core/geo.dart';
import 'package:deligro_customer/data/order_repository.dart';
import 'package:deligro_customer/features/location/map_picker.dart';
import 'package:deligro_customer/features/orders/orders_screen.dart';
import 'package:deligro_customer/features/orders/tracking_screen.dart';
import 'package:deligro_customer/models/order.dart';
import 'package:deligro_customer/models/settings.dart';
import 'package:deligro_customer/models/tracking.dart';
import 'package:deligro_customer/state/prefs.dart';
import 'package:deligro_customer/state/providers.dart';
import 'package:deligro_customer/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

final _client = SupabaseClient(
  'http://localhost:1',
  'test-key',
  authOptions: const AuthClientOptions(autoRefreshToken: false),
);

const _id = '3be2e4c7-46d6-4415-98a5-9b341acf17b9';

Order _order(String id, String name, int total, String status) => Order.fromRow({
      'id': id,
      'status': status,
      'total': total,
      'delivery_fee': 20,
      'tax_amount': 5,
      'tip': 0,
      'discount': 0,
      'payment_method': 'cod',
      'payment_status': 'paid',
      'created_at': DateTime(2026, 11, 2, 11, 23).toUtc().toIso8601String(),
      'address': {'label': 'Home', 'line': 'House 12, Station Road, Bemetara'},
      'order_items': [
        {'name': 'Chicken Biryani', 'qty': 2, 'price': 173, 'menu_items': {'external_id': 'e1', 'veg': false}},
      ],
      'restaurants': {'slug': 'sonna-da-dhaba', 'name': name, 'eta_min': 25},
    });

class _Orders extends OrderRepository {
  _Orders({this.road, this.status = 'ON_THE_WAY'}) : super(_client, ApiClient(_client.auth));
  final RoadRoute? road;
  final String status;
  var roadCalls = 0;

  @override
  Future<RoadRoute?> roadRoute(String orderId) async {
    roadCalls++;
    return road;
  }

  @override
  Future<TrackingSnapshot> tracking(String orderId) async => TrackingSnapshot.fromJson({
        'status': status,
        'eta': {'minutesRemaining': 9, 'late': false, 'lateByMinutes': 0},
        'rider': null,
        'restaurant': {'lat': 21.70, 'lng': 81.50},
        'destination': {'lat': 21.72, 'lng': 81.50},
        'riderPosition': {'lat': 21.71, 'lng': 81.50},
        'riderPositionSource': 'estimated',
      });

  @override
  Future<({String? url, bool removed})> proof(String orderId) async => (url: null, removed: false);
  @override
  Future<({int rating, String? comment})?> riderRating(String orderId) async => null;
}

late SharedPreferences _prefs;

Future<void> _open(WidgetTester tester, Widget home, {_Orders? repo, List<Order> orders = const [], String status = 'on_the_way'}) async {
  tester.view.physicalSize = const Size(1080, 3400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      prefsProvider.overrideWithValue(_prefs),
      supabaseProvider.overrideWithValue(_client),
      userIdProvider.overrideWithValue('u1'),
      settingsProvider.overrideWith((_) async => PlatformSettings.defaults),
      orderProvider.overrideWith((_, _) async => _order(_id, 'Sonna Da Dhaba', 413, status)),
      activeOrderProvider.overrideWith((_) async => null),
      myOrdersProvider.overrideWith((_) async => orders),
      orderRepoProvider.overrideWithValue(repo ?? _Orders()),
    ],
    child: MaterialApp(theme: buildTheme(Brightness.light), home: home),
  ));
  for (var i = 0; i < 4; i++) {
    await tester.pump(const Duration(milliseconds: 20));
  }
}

Future<void> _leave(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(seconds: 4));
}

FlutterMap _map(WidgetTester tester) => tester.widget<FlutterMap>(find.byType(FlutterMap));

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    GoogleFonts.config.allowRuntimeFetching = false;
    SharedPreferences.setMockInitialValues({});
    _prefs = await SharedPreferences.getInstance();
  });

  group('the delivery area', () {
    test('the circle is the server\'s: inside at 24 km, outside at 26, no limit at 0', () {
      expect(insideDeliveryArea(pinnedLat + 24 / 111.195, pinnedLng, 25), isTrue);
      expect(insideDeliveryArea(pinnedLat + 26 / 111.195, pinnedLng, 25), isFalse);
      expect(insideDeliveryArea(28.6, 77.2, 0), isTrue);
    });

    test('every point of the drawn ring is the radius away', () {
      for (final (lat, lng) in deliveryAreaCircle(25)) {
        expect(haversineKm(pinnedLat, pinnedLng, lat, lng), closeTo(25, .1));
      }
    });
  });

  test('an estimated rider sits on the road, as far along as on the straight line', () {
    // An L: 1 up, then 1 across. Halfway is the corner.
    const path = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0)];
    final (lat, lng) = alongPath(path, (.5, .5), from: (0, 0), to: (1, 1));
    expect(lat, closeTo(1, .01));
    expect(lng, closeTo(0, .01));
  });

  test('a road answer is read, and null or a broken one draws nothing', () {
    final r = RoadRoute.tryParse({'km': 4.2, 'minutes': 9, 'points': [[21.7, 81.5], [21.8, 81.6]]})!;
    expect(r.points.last.lng, 81.6);
    expect(RoadRoute.tryParse(null), isNull);
    expect(RoadRoute.tryParse({'km': 1, 'points': [['x', 1], [2, 3]]}), isNull);
  });

  group('the address map', () {
    testWidgets('moves, but never shows past the delivery area', (tester) async {
      await _open(tester, Builder(builder: (context) => TextButton(
          onPressed: () => showMapPicker(context, lat: 28.6, lng: 77.2), child: const Text('open'))));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      final box = deliveryAreaBox(25);
      MapCamera camera() => MapCamera.of(tester.element(find.byType(TileLayer)));
      // Opened for a spot in Delhi: starts in town instead.
      expect(camera().center.latitude, closeTo(pinnedLat, .01));
      expect(_map(tester).options.interactionOptions.flags & InteractiveFlag.drag, isNot(0));

      _map(tester).mapController!.move(const LatLng(28.6, 77.2), 3);
      await tester.pump();
      _map(tester).mapController!.move(const LatLng(28.6, 77.2), 12);
      await tester.pump();
      final seen = camera().visibleBounds;
      expect(seen.north, lessThanOrEqualTo(box.north + 1e-3));
      expect(seen.east, lessThanOrEqualTo(box.east + 1e-3));
      expect(seen.south, greaterThanOrEqualTo(box.south - 1e-3));
      expect(seen.west, greaterThanOrEqualTo(box.west - 1e-3));

      // The corner of the box is past the circle: it says so and can't be confirmed.
      _map(tester).mapController!.move(LatLng(box.north, box.east), 16);
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Outside our delivery area'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.byType(FilledButton)).onPressed, isNull);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 12));
    });
  });

  group('the tracking map', () {
    const road = RoadRoute(km: 4.2, points: [LatLngPoint(21.70, 81.50), LatLngPoint(21.71, 81.52), LatLngPoint(21.72, 81.50)]);

    testWidgets('stands still and draws the road, asked for once', (tester) async {
      final repo = _Orders(road: road);
      await _open(tester, const TrackingScreen(orderId: _id), repo: repo);
      expect(_map(tester).options.interactionOptions.flags, InteractiveFlag.none);
      final line = tester.widget<PolylineLayer>(find.byWidgetPredicate((w) => w is PolylineLayer)).polylines.single;
      expect(line.points, hasLength(3));
      expect(find.text('4.2 km by road'), findsOneWidget);
      await tester.pump(const Duration(seconds: 4));
      await tester.pump(const Duration(seconds: 4));
      expect(repo.roadCalls, 1);
      await _leave(tester);
    });

    testWidgets('with no road there is no line, not a straight one', (tester) async {
      await _open(tester, const TrackingScreen(orderId: _id), repo: _Orders());
      expect(find.byWidgetPredicate((w) => w is PolylineLayer), findsNothing);
      expect(find.byKey(const Key('road-distance')), findsNothing);
      await _leave(tester);
    });
  });

  group('past orders', () {
    testWidgets('no Again button; every price and date ends on the same edge', (tester) async {
      await _open(tester, const OrdersScreen(), orders: [
        _order('a1', 'Sonna Da Dhaba', 413, 'delivered'),
        _order('a2', 'A very long restaurant name that does not fit on one line', 12999, 'cancelled'),
      ]);
      expect(find.text('Again'), findsNothing);
      final right = tester.getTopRight(find.byKey(const Key('order-price-a1'))).dx;
      for (final k in ['order-price-a2', 'order-date-a1', 'order-date-a2']) {
        expect(tester.getTopRight(find.byKey(Key(k))).dx, closeTo(right, .5), reason: k);
      }
      expect(tester.takeException(), isNull);
      await _leave(tester);
    });

    testWidgets('Order again is on a finished order\'s page, not a live one\'s', (tester) async {
      await _open(tester, const TrackingScreen(orderId: _id), repo: _Orders(status: 'DELIVERED'), status: 'delivered');
      expect(find.byKey(const Key('order-again')), findsOneWidget);
      await _leave(tester);
      await _open(tester, const TrackingScreen(orderId: _id));
      expect(find.byKey(const Key('order-again')), findsNothing);
      await _leave(tester);
    });
  });
}
