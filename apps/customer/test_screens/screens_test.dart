// Pictures of every Customer screen with sample data, for looking at the design
// without a phone or an account. Not part of `flutter test` (it lives outside
// test/) and not a pass/fail gate for the look: a person has to look. It does fail
// on an exception or a layout overflow.
//
//   flutter test test_screens
//   flutter test test_screens --name "home"
//
// PNGs go to build/test_screens/ (or $SHOTS). Text is the real Inter and JetBrains
// Mono when F:/dev/fonts has them, else Segoe UI and Consolas. As in the app, plain
// text styles use Inter Regular with the weight drawn on by Flutter.
//
// Under each picture's name it prints what a person may miss: text under 11, touch
// targets under 44 and low contrast.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:cached_network_image/cached_network_image.dart';
import 'package:deligro_customer/core/api.dart';
import 'package:deligro_customer/core/customer_features.dart';
import 'package:deligro_customer/core/pricing.dart';
import 'package:deligro_customer/data/account_repository.dart';
import 'package:deligro_customer/data/campaign_repository.dart';
import 'package:deligro_customer/data/checkout_repository.dart';
import 'package:deligro_customer/data/order_repository.dart';
import 'package:deligro_customer/data/wallet_repository.dart';
import 'package:deligro_customer/features/auth/login_screen.dart';
import 'package:deligro_customer/features/checkout/checkout_screen.dart';
import 'package:deligro_customer/features/home/home_screen.dart';
import 'package:deligro_customer/features/location/address_form.dart';
import 'package:deligro_customer/features/location/location_screen.dart';
import 'package:deligro_customer/features/orders/orders_screen.dart';
import 'package:deligro_customer/features/orders/receipt_screen.dart';
import 'package:deligro_customer/features/orders/tracking_screen.dart';
import 'package:deligro_customer/features/profile/about_screen.dart';
import 'package:deligro_customer/features/profile/addresses_screen.dart';
import 'package:deligro_customer/features/profile/favorites_screen.dart';
import 'package:deligro_customer/features/profile/help_screen.dart';
import 'package:deligro_customer/features/profile/privacy_screen.dart';
import 'package:deligro_customer/features/profile/profile_screen.dart';
import 'package:deligro_customer/features/profile/wallet_screen.dart';
import 'package:deligro_customer/features/restaurant/restaurant_screen.dart';
import 'package:deligro_customer/features/search/search_screen.dart';
import 'package:deligro_customer/features/shell/home_shell.dart';
import 'package:deligro_customer/features/shell/not_found_screen.dart';
import 'package:deligro_customer/features/stores/stores_screen.dart';
import 'package:deligro_customer/models/address.dart';
import 'package:deligro_customer/models/banner.dart';
import 'package:deligro_customer/models/order.dart';
import 'package:deligro_customer/models/restaurant.dart';
import 'package:deligro_customer/models/settings.dart';
import 'package:deligro_customer/models/tracking.dart';
import 'package:deligro_customer/models/wallet.dart';
import 'package:deligro_customer/models/weather.dart';
import 'package:deligro_customer/state/campaigns.dart';
import 'package:deligro_customer/state/festival.dart';
import 'package:deligro_customer/state/prefs.dart';
import 'package:deligro_customer/state/privacy.dart';
import 'package:deligro_customer/state/providers.dart';
import 'package:deligro_customer/theme/app_theme.dart';
import 'package:deligro_customer/widgets/cart_widgets.dart';
import 'package:deligro_customer/widgets/splash.dart';
import 'package:deligro_motion/deligro_motion.dart';
import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
// ignore: depend_on_referenced_packages
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../test/permission_gate_test.dart' show FakePhone;

// ---------------------------------------------------------------- fonts

Future<void> _font(String family, List<String> files) async {
  final loader = FontLoader(family);
  for (final f in files) {
    final real = File('F:/dev/fonts/$f');
    final bold = f.contains('-6') || f.contains('-7') || f.contains('-8') || f.contains('-9');
    final stand = f.startsWith('Inter') ? (bold ? 'segoeuib.ttf' : 'segoeui.ttf') : (bold ? 'consolab.ttf' : 'consola.ttf');
    final bytes = (real.existsSync() ? real : File('C:/Windows/Fonts/$stand')).readAsBytesSync();
    loader.addFont(Future.value(ByteData.view(bytes.buffer)));
  }
  await loader.load();
}

Future<void> _fonts() async {
  for (final w in FontWeight.values) {
    // One file per family, as google_fonts loads them on a phone.
    final n = w.value.clamp(400, 900);
    await _font(GoogleFonts.inter(fontWeight: w).fontFamily!, ['Inter-$n.ttf']);
    await _font(GoogleFonts.jetBrainsMono(fontWeight: w).fontFamily!, ['JetBrainsMono-${n.clamp(400, 800)}.ttf']);
  }
  // The rupee sign isn't in Google's JetBrains Mono; a phone takes it from Roboto.
  await _font('JetBrainsMono', ['Inter-600.ttf']);
  await _font('Roboto', ['Inter-400.ttf', 'Inter-500.ttf', 'Inter-700.ttf']);
  await _font('MaterialIcons', ['../flutter/bin/cache/artifacts/material_fonts/materialicons-regular.otf']);
}

// ---------------------------------------------------------------- sample data

const _slug = 'sonna-da-dhaba';
const _orderId = '3be2e4c7-46d6-4415-98a5-9b341acf17b9';
const _photo = 'https://example.invalid/p.jpg';

Map<String, dynamic> _dish(int i, String name, int price, {int? sale, bool veg = true, String cat = 'Mains', bool popular = false, bool ok = true, bool photo = true, Map<String, dynamic> more = const {}}) => {
      'id': 'u$i', 'external_id': 'e$i', 'name': name,
      'description': 'Slow-cooked, rich and creamy. Serves two generously with naan and a little salad.',
      'price': price, 'discount_price': sale, 'veg': veg, 'available': ok, 'category': cat, 'popular': popular,
      'image_url': photo ? _photo : null, ...more,
    };

final _menu = [
  _dish(1, 'Paneer Butter Masala Special Family Pack', 280, sale: 249, popular: true),
  _dish(2, 'Chicken Biryani', 190, veg: false, cat: 'Rice & Biryani', popular: true),
  _dish(3, 'Pizza Margherita', 199, popular: true, more: {
    'menu_item_variants': [
      {'id': 'v1', 'name': 'Regular 7 inch', 'price': 199, 'available': true, 'sort_order': 1},
      {'id': 'v2', 'name': 'Large 12 inch, serves four', 'price': 99999, 'available': true, 'sort_order': 2},
      {'id': 'v3', 'name': 'Medium', 'price': 299, 'available': false, 'sort_order': 3},
    ],
    'menu_item_addon_groups': [
      {'id': 'g1', 'name': 'Extra toppings and cheese', 'min_select': 0, 'max_select': 3, 'sort_order': 1, 'menu_item_addons': [
        {'id': 'a1', 'name': 'Extra cheese', 'price': 40, 'available': true},
        {'id': 'a2', 'name': 'Olives and jalapenos', 'price': 30, 'available': true},
        {'id': 'a3', 'name': 'Onion', 'price': 0, 'available': true},
      ]},
    ],
  }),
  _dish(4, 'Dal Makhani', 160, ok: false),
  _dish(5, 'Party Platter for Fifty Guests with Desserts', 99999, sale: 89999, photo: false),
  _dish(6, 'Veg Pulao', 140, cat: 'Rice & Biryani', photo: false),
  _dish(7, 'Masala Tea', 20, cat: 'Drinks', photo: false),
];

Restaurant _shop(String id, String slug, String name, {bool open = true, String? offer, double rating = 4.6, int n = 120, bool busy = false, List<String> cuisines = const ['North Indian', 'Biryani'], bool menu = true, String? tagline}) => Restaurant.fromRow({
      'id': id, 'slug': slug, 'name': name, 'tagline': tagline ?? 'North Indian and tandoor, cooked to order', 'is_open': open, 'cuisines': cuisines,
      'rating': rating, 'rating_count': n, 'eta_min': 25, 'eta_max': 35, 'lat': 21.725, 'lng': 81.534, 'offer': offer,
      'address': 'Shop 4, Station Road, near the old bus stand, Bemetara', 'image_url': '',
      'accent_tint': 'linear-gradient(135deg,#f6c453,#e8552d)', 'opening_time': '10:00:00',
      if (busy) 'busy_until': DateTime.now().add(const Duration(hours: 1)).toUtc().toIso8601String(),
      if (busy) 'busy_extra_minutes': 15,
      'menu_items': menu ? _menu : const [],
    }, status: open ? 'open' : 'outside_hours');

final _shops = [
  _shop('r1', _slug, 'Sonna Da Dhaba and Family Restaurant, Station Road', offer: 'Flat 20% off above ₹299', busy: true),
  _shop('r2', 'spice-hub', 'Spice Hub', rating: 0, n: 0),
  _shop('r3', 'sweet-corner', 'Sweet Corner', cuisines: ['Desserts', 'Bakery'], offer: '20% OFF', rating: 4.2, n: 31),
  _shop('r4', 'closed-cafe', 'Closed Cafe', open: false),
];

Map<String, dynamic> _row(String status, {String id = _orderId, int points = 0, String pay = 'pending', int days = 0, bool big = false, String shop = 'Sonna Da Dhaba and Family Restaurant'}) => {
      'id': id, 'status': status, 'total': big ? 99999 : 413, 'delivery_fee': 29, 'tax_amount': 18, 'tip': 0, 'discount': 60, 'coupon_code': 'WELCOME60',
      'wallet_points_used': points, 'payment_method': 'cod', 'payment_status': pay,
      'created_at': DateTime.now().subtract(Duration(days: days, minutes: 4)).toUtc().toIso8601String(),
      'address': {'label': 'Home', 'line': 'House 12, Gali 4, Station Road, Bemetara, Chhattisgarh 491335'},
      if (status == 'cancelled') 'cancelled_by': 'vendor',
      if (status == 'cancelled') 'cancellation_reason': 'The kitchen ran out of rice',
      'order_items': [
        {'name': 'Chicken Biryani', 'qty': 2, 'price': 173, 'menu_items': {'external_id': 'e2', 'veg': false}},
        {'name': 'Pizza Margherita (Large 12 inch)', 'qty': 1, 'price': big ? 99653 : 80, 'options': {'addons': [{'name': 'Extra cheese'}, {'name': 'Olives and jalapenos'}]}, 'menu_items': {'external_id': 'e3', 'veg': true}},
      ],
      'restaurants': {'slug': _slug, 'name': shop, 'eta_min': 25},
    };

PlatformSettings _settings({bool accepting = true, bool online = false}) => PlatformSettings(
      charges: const ChargesConfig(deliveryFee: 29, taxRate: 0.05, freeDeliveryThreshold: 499),
      minOrder: 0, acceptingOrders: accepting, maintenanceMessage: '', featureOnlinePayment: online, deliveryRadiusKm: 25,
      supportPhone: '+91 99999 99999', supportEmail: 'support@deligro.app', supportWhatsapp: '919999999999',
      featureGrocery: true, featurePickDrop: true, featurePharmacy: false,
    );

const _home = SavedAddress(id: 'a1', label: 'Home', line: 'House 12, Gali 4, Station Road, Bemetara, Chhattisgarh 491335', lat: 21.7157, lng: 81.5335, isDefault: true);
const _work = SavedAddress(id: 'a2', label: 'Mom\'s place in Berla', line: 'Near the temple, blue gate, Berla, Bemetara, Chhattisgarh 491332', lat: null, lng: null, isDefault: false);

// ---------------------------------------------------------------- fakes

final _client = SupabaseClient('http://localhost:1', 'test-key', authOptions: const AuthClientOptions(autoRefreshToken: false));
final _api = ApiClient(_client.auth);
Never _down() => throw ApiException(0, 'network');

/// No photo ever arrives, so tiles show the gradient a slow phone shows.
class _NoPhotos implements BaseCacheManager {
  @override
  Stream<FileResponse> getFileStream(String url, {String? key, Map<String, String>? headers, bool withProgress = false}) =>
      Stream.error('no photos here');
  @override
  Object? noSuchMethod(Invocation invocation) => throw UnimplementedError('${invocation.memberName}');
}

class _Addresses extends AddressesNotifier {
  _Addresses(this.list);
  final List<SavedAddress>? list;
  @override
  Future<List<SavedAddress>> build() async => list ?? _down();
}

class _Checkout extends CheckoutRepository {
  _Checkout({this.limit = 5000, this.online = false, this.outside = false}) : super(_api);
  final int limit;
  final bool online;
  final bool outside;
  @override
  Future<Serviceability> serviceability(String slug, double lat, double lng) async =>
      outside ? const Serviceability('out_of_range', 41.3, 25, null) : const Serviceability('in_range', 1.2, 25, null);
  @override
  Future<PaymentRules> paymentRules(String slug) async => PaymentRules(true, online, limit);
  @override
  Future<({String code, int discount})> validateCoupon(String code, int subtotal, String slug, {List<({String menuItemId, int qty, String? variantId, List<String> addonIds})>? items}) async {
    if (code == 'OLD') throw ApiException(400, 'expired');
    return (code: code, discount: 60);
  }
}

class _Orders extends OrderRepository {
  _Orders(this.snap, {this.rated = false}) : super(_client, _api);
  final Map<String, dynamic>? snap;
  final bool rated;
  @override
  Future<TrackingSnapshot> tracking(String orderId) async => snap == null ? _down() : TrackingSnapshot.fromJson(snap!);
  @override
  Future<RoadRoute?> roadRoute(String orderId) async => const RoadRoute(km: 3.4, points: [LatLngPoint(21.716, 81.534), LatLngPoint(21.721, 81.539), LatLngPoint(21.73, 81.541)]);
  @override
  Future<({String? url, bool removed})> proof(String orderId) async => (url: 'https://example.invalid/x', removed: false);
  @override
  Future<({int rating, String? comment})?> riderRating(String orderId) async => rated ? (rating: 4, comment: 'Very polite and quick') : null;
}

class _Account extends AccountRepository {
  _Account() : super(_client, _api);
  @override
  Future<Profile?> profile() async =>
      Profile(id: 'u1', fullName: 'Ashalata Venkataraman Krishnamurthy', phone: '+919876543210', avatarUrl: null, role: 'customer', createdAt: DateTime(2026, 8, 1));
  @override
  Future<({bool devMode, String? devCode})> requestOtp(String phone) async => (devMode: true, devCode: '482913');
  @override
  Future<bool> verifyOtp(String phone, String code) async => throw ApiException(400, 'invalid_code');
  @override
  Future<CustomerFeatures> features() async => CustomerFeatures.unknown;
}

class _Wallet extends WalletRepository {
  _Wallet(this.balance, {this.moves = const []}) : super(_api);
  final int balance;
  final List<Map<String, dynamic>> moves;
  @override
  Future<WalletInfo> wallet({String? cursor}) async => WalletInfo.fromJson({'enabled': true, 'balance': balance, 'moves': moves, 'nextCursor': moves.isEmpty ? null : 'x'});
  @override
  Future<String> changeCode(String orderId) async => '482913';
}

class _Campaigns extends CampaignRepository {
  _Campaigns() : super(_api);
  @override
  Future<LivePlacements> live() async => LivePlacements.empty;
  @override
  Future<void> track(String campaignId, String kind, {String? itemId}) async {}
  @override
  Future<void> trackBanner(String bannerId, String kind, String placement) async {}
}

PrivacyApi _privacy() => PrivacyApi(
      get: (path) async => switch (path) {
        '/api/privacy/consent' => {'choices': [for (final c in customerPrivacy.consents) {'purpose': c.purpose, 'inUse': c.inUse, 'title': c.title, 'summary': c.summary, 'detail': c.detail, 'whenOff': c.whenOff, 'version': c.version, 'granted': false}]},
        '/api/privacy/deletion' => {'request': null},
        _ => {'orders': <Object>[]},
      },
      post: (_, _) async => {'ok': true},
      delete: (_) async => {'ok': true},
    );

Map<String, dynamic> _festival() => {
      'id': 'ny', 'key': 'new-year', 'name': 'New Year',
      'startsAt': DateTime.now().subtract(const Duration(days: 1)).toUtc().toIso8601String(),
      'endsAt': DateTime.now().add(const Duration(days: 1)).toUtc().toIso8601String(),
      'greeting': {'title': 'Happy New Year', 'subtitle': 'Start the year with good food'},
      'motion': 'sparkle', 'intensity': 'full', 'motif': 'star',
      'light': {'accent': '#4a3fb5', 'accentSoft': '#eae8fb', 'accentInk': '#3f35a0', 'onAccent': '#ffffff', 'bannerFrom': '#241e66', 'bannerTo': '#5b3fa8', 'onBanner': '#ffffff'},
      'dark': {'accent': '#a79dff', 'accentSoft': '#28224f', 'accentInk': '#bdb5ff', 'onAccent': '#130d38', 'bannerFrom': '#1f1a57', 'bannerTo': '#4a3390', 'onBanner': '#ffffff'},
    };

Map<String, dynamic> _snap(String status, {Map<String, dynamic> more = const {}}) => {
      'status': status, 'eta': {'minutesRemaining': 18, 'late': false, 'lateByMinutes': 0, 'expectedAt': DateTime.now().add(const Duration(minutes: 18)).toIso8601String()},
      'rider': status == 'ON_THE_WAY' || status == 'DELIVERED' ? {'name': 'Ravindra Kumar Chandrakar', 'id': 'AB12CD34', 'phone': '+919999999999'} : null,
      'restaurant': null, 'destination': null, 'riderPositionSource': 'none', ...more,
    };

const _twoDishes = '{"slug":"$_slug","restaurantName":"Sonna Da Dhaba and Family Restaurant, Station Road","lines":['
    '{"itemId":"e2","name":"Chicken Biryani","price":190,"qty":2,"veg":false},'
    '{"itemId":"e3","name":"Pizza Margherita","price":239,"qty":1,"veg":true,"variantId":"v1","addonIds":["a1"],"options":"Regular 7 inch · Extra cheese"}]}';
const _bigBasket = '{"slug":"$_slug","restaurantName":"Sonna Da Dhaba","lines":['
    '{"itemId":"e5","name":"Party Platter for Fifty Guests with Desserts","price":89999,"qty":12,"veg":true},'
    '{"itemId":"e2","name":"Chicken Biryani","price":190,"qty":2,"veg":false}]}';

// ---------------------------------------------------------------- harness

class _Look {
  const _Look(this.tag, this.size, this.scale, this.b, {this.festival = false});
  final String tag;
  final Size size;
  final double scale;
  final Brightness b;
  final bool festival;
}

const _light = _Look('360', Size(360, 740), 1, Brightness.light);
const _small = _Look('320', Size(320, 640), 1.3, Brightness.light);
const _dark = _Look('dark', Size(360, 740), 1, Brightness.dark);
const _every = [_light, _small, _dark];

final _out = Directory(Platform.environment['SHOTS'] ?? 'build/test_screens');
final _root = GlobalKey();
final _errors = <String>[];

/// What one picture is made of; everything has an ordinary default.
class _World {
  _World({
    this.cart, this.features = CustomerFeatures.unknown, this.shops, this.noShops = false, this.loading = false, this.order,
    this.orders, this.snap, this.wallet = 0, this.moves = const [], this.addresses = const [_home, _work],
    this.settings, this.checkout, this.weather = false, this.active = false, this.user = 'u1',
    this.history = const [], this.down = false, this.rated = false, this.banners = true, this.shop, this.favourite = true, this.located = false,
  });
  final String? cart, user;
  final CustomerFeatures features;
  final List<Restaurant>? shops;
  final bool noShops, loading, weather, active, down, rated, banners, favourite, located;
  final Map<String, dynamic>? order, snap;
  final List<Map<String, dynamic>>? orders;
  final int wallet;
  final List<Map<String, dynamic>> moves;
  final List<SavedAddress>? addresses;
  final PlatformSettings? settings;
  final CheckoutRepository? checkout;
  final List<String> history;
  final Restaurant? shop;
}

class _Fixed extends CustomerFeaturesNotifier {
  _Fixed(this.f);
  final CustomerFeatures f;
  @override
  CustomerFeatures build() => f;
  @override
  Future<void> reload() async {}
}

GoRouter _router(String at) {
  GoRoute page(String path, Widget Function(GoRouterState s) child) => GoRoute(path: path, builder: (_, s) => child(s));
  return GoRouter(
    initialLocation: at,
    errorBuilder: (_, _) => const NotFoundScreen(),
    routes: [
      page('/login', (s) => LoginScreen(next: s.uri.queryParameters['next'])),
      page('/restaurant/:slug', (s) => RestaurantScreen(slug: s.pathParameters['slug']!)),
      page('/checkout', (_) => const CheckoutScreen()),
      page('/location', (_) => const LocationScreen()),
      page('/privacy', (_) => const PrivacyScreen()),
      page('/track', (_) => const TrackingScreen(orderId: _orderId)),
      page('/receipt', (_) => const ReceiptScreen(orderId: _orderId)),
      page('/wallet', (_) => const WalletScreen()),
      page('/addresses', (_) => const AddressesScreen()),
      page('/favorites', (_) => const FavoritesScreen()),
      page('/help', (_) => const HelpScreen(orderId: _orderId)),
      page('/about', (_) => const AboutScreen()),
      page('/splash', (_) => const Scaffold(body: SplashArt())),
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => HomeShell(shell: shell),
        branches: [
          for (final (path, child) in <(String, Widget Function(GoRouterState))>[
            ('/', (_) => const HomeScreen()),
            ('/stores', (s) => StoresScreen(category: s.uri.queryParameters['category'])),
            ('/search', (s) => SearchScreen(key: ValueKey(s.uri.toString()), query: s.uri.queryParameters['q'], category: s.uri.queryParameters['category'])),
            ('/orders', (_) => const OrdersScreen()),
            ('/profile', (_) => const ProfileScreen()),
          ])
            StatefulShellBranch(routes: [page(path, child)]),
        ],
      ),
    ],
  );
}

late SharedPreferences _prefs;

Future<void> _open(WidgetTester t, String at, _Look look, _World w) async {
  const dpr = 2.0;
  t.view.physicalSize = look.size * dpr;
  t.view.devicePixelRatio = dpr;
  // A status bar and a gesture bar, so nothing hides under them.
  t.view.padding = const FakeViewPadding(top: 28 * dpr, bottom: 20 * dpr);
  t.view.viewPadding = const FakeViewPadding(top: 28 * dpr, bottom: 20 * dpr);
  addTearDown(t.view.reset);
  // ignore: invalid_use_of_visible_for_testing_member
  SharedPreferences.setMockInitialValues({
    'deligro-cart': ?w.cart,
    if (w.history.isNotEmpty) 'deligro-search-history': w.history,
    if (w.located) 'deligro-location': jsonEncode({'lat': 21.7157, 'lng': 81.5335, 'label': 'Mahamaya Mandir Station Road', 'sublabel': 'Bemetara, Chhattisgarh', 'addressId': 'a1'}),
    if (look.festival) 'festival': jsonEncode(_festival()),
  });
  _prefs = await SharedPreferences.getInstance();
  // ignore: invalid_use_of_visible_for_testing_member
  FestivalLayer.resetPlayed();
  final shops = w.noShops ? const <Restaurant>[] : (w.shops ?? _shops);
  Future<List<T>> list<T>(List<T> v) => w.loading ? Completer<List<T>>().future : (w.down ? Future.error(ApiException(0, 'network')) : Future.value(v));
  final order = w.order == null ? null : Order.fromRow(w.order!);
  final router = _router(at);
  addTearDown(router.dispose);
  await t.pumpWidget(ProviderScope(
    retry: (_, _) => null,
    overrides: [
      prefsProvider.overrideWithValue(_prefs),
      supabaseProvider.overrideWithValue(_client),
      apiProvider.overrideWithValue(_api),
      userIdProvider.overrideWithValue(w.user),
      legalLinksProvider.overrideWith((_) async => (terms: 'https://x.invalid/t', privacy: 'https://x.invalid/p')),
      customerFeaturesProvider.overrideWith(() => _Fixed(w.features)),
      settingsProvider.overrideWith((_) async => w.settings ?? _settings()),
      campaignRepoProvider.overrideWithValue(_Campaigns()),
      restaurantsProvider.overrideWith((_) => list(shops)),
      searchCatalogProvider.overrideWith((_) => list(shops)),
      dishPreviewProvider.overrideWith((_, id) async => id == 'r1' ? _shops.first.menu.where((m) => m.image != null).take(3).toList() : const []),
      restaurantProvider.overrideWith((_, slug) async {
        if (w.loading) await Completer<void>().future;
        if (w.down) _down();
        return w.shop ?? _shops.where((s) => s.slug == slug).firstOrNull;
      }),
      weatherNowProvider.overrideWith((_) async => [if (w.weather) const ZoneWeather(zoneName: 'Bemetara', level: 'heavy_rain', extraMinutes: 20)]),
      homeBannersProvider.overrideWith((_) async => [
            if (w.banners) ...[
              const PromoBanner(id: 'b1', headline: 'Free delivery on every order above ₹499', description: 'All week, from every kitchen in Bemetara', ctaLabel: 'Order now', targetType: 'food', targetValue: null, image: null, tint: 'linear-gradient(135deg,#34406b,#0f172a)'),
              const PromoBanner(id: 'b2', headline: 'Sweets', description: null, ctaLabel: null, targetType: 'food', targetValue: null, image: null, tint: null),
            ],
          ]),
      categoryImagesProvider.overrideWith((_) async => const {}),
      activeOrderProvider.overrideWith((_) async => w.active ? Order.fromRow(_row('on_the_way')) : null),
      myOrdersProvider.overrideWith((_) => list([for (final r in w.orders ?? const <Map<String, dynamic>>[]) Order.fromRow(r)])),
      orderProvider.overrideWith((_, _) async => w.down ? _down() : order),
      favoritesProvider.overrideWith((_) => list(w.favourite ? shops.take(2).toList() : const <Restaurant>[])),
      isFavoriteProvider.overrideWith((_, _) async => true),
      addressesProvider.overrideWith(() => _Addresses(w.addresses)),
      checkoutRepoProvider.overrideWithValue(w.checkout ?? _Checkout()),
      orderRepoProvider.overrideWithValue(_Orders(w.snap, rated: w.rated)),
      accountRepoProvider.overrideWithValue(_Account()),
      walletRepoProvider.overrideWithValue(_Wallet(w.wallet, moves: w.moves)),
      privacyApiProvider.overrideWithValue(_privacy()),
      permissionDeviceProvider.overrideWithValue(FakePhone()),
    ],
    child: RepaintBoundary(
      key: _root,
      child: Consumer(builder: (context, ref, _) {
        final f = ref.watch(festivalProvider);
        return MaterialApp.router(
          debugShowCheckedModeBanner: false,
          theme: buildTheme(Brightness.light, f?.light),
          darkTheme: buildTheme(Brightness.dark, f?.dark),
          themeMode: look.b == Brightness.light ? ThemeMode.light : ThemeMode.dark,
          routerConfig: router,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(look.scale)),
            child: child!,
          ),
        );
      }),
    ),
  ));
  await _wait(t);
}

/// Lets the sample answers arrive and the entrances finish. Not pumpAndSettle:
/// tracking polls for ever.
Future<void> _wait(WidgetTester t, [int tenths = 10]) async {
  for (var i = 0; i < tenths; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

ProviderContainer _c(WidgetTester t) => ProviderScope.containerOf(t.element(find.byKey(_root)));

Future<void> _shot(WidgetTester t, String name, _Look look) async {
  await t.runAsync(() async {
    for (final e in find.byType(Image).evaluate()) {
      final p = (e.widget as Image).image;
      if (p is AssetImage || p is ResizeImage) await precacheImage(p, e);
    }
  });
  await _wait(t, 5);
  final file = '$name-${look.tag}';
  await t.runAsync(() async {
    final box = _root.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final img = await box.toImage(pixelRatio: 2);
    final png = await img.toByteData(format: ui.ImageByteFormat.png);
    File('${_out.path}/$file.png')
      ..createSync(recursive: true)
      ..writeAsBytesSync(png!.buffer.asUint8List());
  });
  await _notes(t, file, look);
}

Future<void> _notes(WidgetTester t, String file, _Look look) async {
  final notes = <String>{};
  void walk(RenderObject o) {
    if (o is RenderParagraph) {
      o.text.visitChildren((s) {
        final size = s.style?.fontSize;
        if (s is TextSpan && (s.text?.trim().isNotEmpty ?? false) && size != null && size < 11) notes.add('small text $size: "${s.text}"');
        return true;
      });
    }
    o.visitChildren(walk);
  }

  walk(_root.currentContext!.findRenderObject()!);
  if (look.scale == 1) {
    for (final g in [const MinimumTapTargetGuideline(size: Size(44, 44), link: ''), textContrastGuideline]) {
      final r = await g.evaluate(t);
      if (!r.passed) {
        for (final line in (r.reason ?? '').split('\n')) {
          final m = RegExp(r'label: "([^"]*)"').firstMatch(line)?.group(1);
          if (line.contains('expected tap target') || line.contains('contrast ratio')) {
            notes.add('${m ?? ''} ${line.replaceAll(RegExp(r'SemanticsNode#\d+\(.*?\):? ?'), '')}'.trim());
          }
        }
      }
    }
  }
  if (notes.isNotEmpty) debugPrint('$file\n  ${notes.join('\n  ')}');
}

/// One scenario in each look. [act] taps its way to more pictures.
void _screen(String name, String at, _World Function() world, {List<_Look> looks = _every, Future<void> Function(WidgetTester t, _Look look)? act}) {
  for (final look in looks) {
    testWidgets('$name ${look.tag}', (t) async {
      final semantics = t.ensureSemantics();
      debugDisableShadows = false;
      _errors.clear();
      final before = FlutterError.onError;
      FlutterError.onError = (d) => _errors.add('${d.exceptionAsString().split('\n').first} ${RegExp(r'file:///\S+').firstMatch(d.toString())?.group(0) ?? ''}');
      try {
        await _open(t, at, look, world());
        await _shot(t, name, look);
        if (act != null) await act(t, look);
        await t.pumpWidget(const SizedBox());
        await t.pump(const Duration(seconds: 8));
      } finally {
        FlutterError.onError = before;
        debugDisableShadows = true;
        semantics.dispose();
      }
      expect(_errors.toSet(), isEmpty);
    });
  }
}

/// Scrolls the page itself, not a rail inside it.
Future<void> _down2(WidgetTester t, double by) async {
  final page = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).hitTestable();
  await t.drag(page.first, Offset(0, -by), warnIfMissed: false);
  await _wait(t, 8);
}

void main() {
  setUpAll(() async {
    GoogleFonts.config.allowRuntimeFetching = false;
    CachedNetworkImageProvider.defaultCacheManager = _NoPhotos();
    // The map keeps its tiles in the app's cache folder.
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('plugins.flutter.io/path_provider'), (_) async => Directory.systemTemp.path);
    await _fonts();
  });

  const more = _Look('more', Size(360, 740), 1, Brightness.light);

  _screen('splash', '/splash', _World.new, looks: [_light, _small]);

  _screen('sign-in', '/login', () => _World(user: null), act: (t, look) async {
    await t.enterText(find.byType(TextField), '1234567890');
    await _wait(t, 3);
    await _shot(t, 'sign-in-bad-number', look);
    await t.enterText(find.byType(TextField), '9876543210');
    await _wait(t, 3);
    await t.ensureVisible(find.text('Get OTP'));
    await t.tap(find.text('Get OTP'));
    await _wait(t);
    await t.enterText(find.byType(TextField), '482');
    await _wait(t, 3);
    await _shot(t, 'otp', look);
    await t.enterText(find.byType(TextField), '482910');
    await _wait(t);
    await _shot(t, 'otp-wrong', look);
    await _wait(t, 330);
  });

  _screen('home', '/', () => _World(cart: _twoDishes, located: true), act: (t, look) async {
    await _down2(t, 420);
    await _shot(t, 'home-2', look);
    await _down2(t, 700);
    await _shot(t, 'home-3', look);
  });
  _screen('home-busy-day', '/', () => _World(settings: _settings(accepting: false), weather: true, active: true, located: true));
  _screen('home-loading', '/', () => _World(loading: true), looks: [_light, _dark]);
  _screen('home-error', '/', () => _World(down: true, banners: false), looks: [_light, _small]);
  _screen('home-empty', '/', () => _World(noShops: true, banners: false), looks: [_light, _small]);
  for (final b in Brightness.values) {
    for (final size in [(_light, '360'), (_small, '320')]) {
      final look = _Look('${size.$2}-${b.name}', size.$1.size, size.$1.scale, b, festival: true);
      _screen('home-festival', '/', () => _World(cart: _twoDishes, active: true, located: true), looks: [look], act: (t, look) async {
        _c(t).read(splashGoneProvider.notifier).set();
        await _wait(t, 25);
        await _shot(t, 'home-festival-playing', look);
        await _wait(t, 80);
      });
    }
  }
  const party = _Look('festival', Size(360, 740), 1, Brightness.light, festival: true);
  _screen('stores-groceries', '/stores?category=groceries', _World.new, looks: [..._every, party]);
  _screen('stores-pick-drop', '/stores?category=pick-drop', _World.new, looks: [..._every, party]);
  _screen('stores', '/stores', _World.new, act: (t, look) async {
    await _down2(t, 1400);
    await _shot(t, 'stores-2', look);
  });
  _screen('stores-none', '/stores?category=dairy', _World.new, looks: [_light, _small]);

  _screen('search-idle', '/search', () => _World(history: ['paneer butter masala with garlic naan', 'biryani']));
  _screen('search-results', '/search?q=pi', () => _World(cart: _bigBasket), act: (t, look) async {
    await t.tap(find.text('Shops'));
    await _wait(t);
    await _shot(t, 'search-shops', look);
  });
  _screen('search-category', '/search?category=biryani', _World.new, looks: [_light, _small], act: (t, look) async {
    await t.tap(find.text('Sort'));
    await _wait(t);
    await _shot(t, 'search-sort', look);
  });
  _screen('search-nothing', '/search?q=zebra', _World.new, looks: [_light, _small]);

  _screen('restaurant', '/restaurant/$_slug', () => _World(cart: _twoDishes), act: (t, look) async {
    await _down2(t, 420);
    await _shot(t, 'restaurant-2', look);
    await _down2(t, 700);
    await _shot(t, 'restaurant-3', look);
    await t.tap(find.byTooltip('Search the menu'));
    await _wait(t);
    await t.enterText(find.byType(TextField), 'plat');
    await _wait(t, 5);
    await _shot(t, 'restaurant-search', look);
  });
  _screen('restaurant-closed', '/restaurant/closed-cafe', _World.new, looks: [_light, _small, _dark]);
  _screen('restaurant-loading', '/restaurant/$_slug', () => _World(loading: true), looks: [_light]);
  _screen('restaurant-error', '/restaurant/$_slug', () => _World(down: true), looks: [_light]);
  _screen('restaurant-missing', '/restaurant/nobody', _World.new, looks: [_light, _small]);
  _screen('item', '/restaurant/$_slug', () => _World(cart: _twoDishes), act: (t, look) async {
    final r = _shops.first;
    final row = find.text(r.menu[2].name);
    while (row.evaluate().isEmpty) {
      await _down2(t, 200);
    }
    await t.scrollUntilVisible(row.first, 200, scrollable: find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).first);
    await _wait(t);
    await t.tapAt(t.getTopLeft(row.first) + const Offset(20, 8));
    await _wait(t);
    await _shot(t, 'item-sheet', look);
    await _down2(t, 500);
    await t.tap(find.text('Large 12 inch, serves four'));
    await t.tap(find.text('Extra cheese'));
    await t.tap(find.byTooltip('Add one').hitTestable().last);
    await _wait(t);
    await _shot(t, 'item-sheet-2', look);
  });

  for (final (name, cart) in [('basket', _twoDishes), ('basket-big', _bigBasket)]) {
    _screen(name, '/restaurant/spice-hub', () => _World(cart: cart), looks: name == 'basket' ? _every : [_light, _small], act: (t, look) async {
      await t.tap(find.text('View basket'));
      await _wait(t);
      await _shot(t, '$name-sheet', look);
      await _down2(t, 500);
      await _shot(t, '$name-sheet-2', look);
    });
  }

  Future<void> coupon(WidgetTester t, String code) async {
    final field = find.widgetWithText(TextField, 'Promo code');
    await t.scrollUntilVisible(field, 200, scrollable: find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).first);
    await t.enterText(field, code);
    await _wait(t, 3);
    await t.ensureVisible(find.text('Apply'));
    await _wait(t, 3);
    await t.tap(find.text('Apply'));
    await _wait(t);
  }

  _screen('checkout', '/checkout', () => _World(cart: _twoDishes, wallet: 120), act: (t, look) async {
    await coupon(t, 'OLD');
    await _shot(t, 'checkout-bad-code', look);
    await coupon(t, 'WELCOME60');
    await _shot(t, 'checkout-coupon', look);
    await t.scrollUntilVisible(find.byKey(const Key('wallet-use')), 200, scrollable: find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).first);
    await t.ensureVisible(find.byKey(const Key('wallet-use')));
    await _wait(t, 3);
    await t.tap(find.byKey(const Key('wallet-use')));
    await _wait(t);
    await _shot(t, 'checkout-wallet', look);
    await _down2(t, 1200);
    await _shot(t, 'checkout-bill', look);
  });
  _screen('checkout-over-limit', '/checkout', () => _World(cart: _bigBasket, checkout: _Checkout(limit: 500)), looks: [_light, _small, _dark], act: (t, look) async {
    await _down2(t, 600);
    await _shot(t, 'checkout-over-limit-2', look);
    await _down2(t, 1200);
    await _shot(t, 'checkout-over-limit-3', look);
  });
  _screen('checkout-closed', '/checkout', () => _World(cart: _twoDishes, shop: _shops.last), looks: [_light, _small]);
  _screen('checkout-outside', '/checkout', () => _World(cart: _twoDishes, checkout: _Checkout(outside: true)), looks: [_light, _small]);
  _screen('checkout-no-address', '/checkout', () => _World(cart: _twoDishes, addresses: const []), looks: [_light, _small]);
  _screen('checkout-no-pin', '/checkout', () => _World(cart: _twoDishes, addresses: const [_work]), looks: [_light, _small], act: (t, look) async {
    await t.tap(find.text('Delivery instructions'));
    await _wait(t);
    await _shot(t, 'checkout-details', look);
  });
  _screen('checkout-online', '/checkout', () => _World(cart: _twoDishes, settings: _settings(online: true), checkout: _Checkout(online: true), wallet: 50), looks: [_light, _small], act: (t, look) async {
    await _down2(t, 600);
    await _shot(t, 'checkout-online-2', look);
  });
  _screen('checkout-pick-address', '/checkout', () => _World(cart: _twoDishes), looks: [_light, _small], act: (t, look) async {
    await t.tap(find.text('Change'));
    await _wait(t);
    await _shot(t, 'checkout-address-sheet', look);
  });
  _screen('checkout-empty', '/checkout', _World.new, looks: [_light, _small]);

  _screen('orders', '/orders', () => _World(orders: [
        _row('on_the_way'),
        _row('delivered', id: 'aa11aa11-0000', big: true),
        _row('cancelled', id: 'bb22bb22-0000', days: 1),
        _row('delivered', id: 'cc33cc33-0000', days: 40, shop: 'Spice Hub'),
      ], snap: _snap('ON_THE_WAY', more: {'eta': {'minutesRemaining': 9, 'late': true, 'lateByMinutes': 12}})), act: (t, look) async {
    await _down2(t, 500);
    await _shot(t, 'orders-2', look);
  });
  _screen('orders-empty', '/orders', _World.new, looks: [_light, _small]);
  _screen('orders-error', '/orders', () => _World(down: true), looks: [_light, _small]);
  _screen('orders-loading', '/orders', () => _World(loading: true), looks: [_light]);

  for (final (name, status, m) in [
    ('track-1-sent', 'PLACED', {'cancelSecondsLeft': 14}),
    ('track-2-cooking', 'KITCHEN', {'shopRunningLate': true}),
    ('track-3-packed', 'READY', {'weather': 'Heavy rain in Bemetara: deliveries may take about 20 minutes longer.'}),
    ('track-4-on-the-way', 'ON_THE_WAY', {'eta': {'minutesRemaining': 0, 'late': true, 'lateByMinutes': 12}}),
    ('track-5-arrived', 'ON_THE_WAY', {'riderArrived': true}),
    ('track-6-delivered', 'DELIVERED', <String, dynamic>{}),
    ('track-7-cancelled', 'CANCELLED', <String, dynamic>{}),
  ]) {
    _screen(name, '/track', () => _World(order: _row(status.toLowerCase(), points: status == 'DELIVERED' ? 100 : 0), snap: _snap(status, more: m), wallet: 40, rated: false),
        looks: name.contains('-2-') || name.contains('-3-') || name.contains('-5-') ? [_light, _small] : _every, act: (t, look) async {
      await _down2(t, 520);
      await _shot(t, '$name-2', look);
      await _down2(t, 1200);
      await _shot(t, '$name-3', look);
    });
  }
  _screen('track-map', '/track', () => _World(order: _row('on_the_way'), snap: _snap('ON_THE_WAY', more: {
        'restaurant': {'lat': 21.716, 'lng': 81.534}, 'destination': {'lat': 21.73, 'lng': 81.541}, 'riderPosition': {'lat': 21.722, 'lng': 81.538}, 'riderPositionSource': 'estimated',
      })), looks: [_light, _small]);
  _screen('track-missing', '/track', _World.new, looks: [_light]);
  _screen('receipt', '/receipt', () => _World(order: _row('delivered', points: 100, big: true)));

  _screen('profile', '/profile', () => _World(wallet: 99999), act: (t, look) async {
    await _down2(t, 900);
    await _shot(t, 'profile-2', look);
  });
  _screen('profile-festival', '/profile', () => _World(wallet: 120), looks: [party]);
  _screen('profile-name', '/profile', _World.new, looks: [_light], act: (t, look) async {
    await t.tap(find.byTooltip('Edit name'));
    await _wait(t);
    await _shot(t, 'profile-name-sheet', look);
  });
  _screen('addresses', '/addresses', _World.new);
  _screen('addresses-empty', '/addresses', () => _World(addresses: const []), looks: [_light, _small], act: (t, look) async {
    await t.tap(find.text('Add address').last);
    await _wait(t);
    await _shot(t, 'address-form', look);
  });
  _screen('addresses-error', '/addresses', () => _World(addresses: null), looks: [_light]);
  _screen('location', '/location', () => _World(located: true));
  _screen('wallet', '/wallet', () => _World(wallet: 99999, moves: [
        for (final (i, k, a) in [(1, 'change_credit', 50), (2, 'order_spend', -99999), (3, 'order_return', 120), (4, 'admin_correction', -10)])
          {'id': '$i', 'amount': a, 'kind': k, 'reason': 'Counted twice at the door by mistake', 'orderId': _orderId, 'at': '2026-12-2${i}T10:00:00Z'},
      ]));
  _screen('wallet-empty', '/wallet', _World.new, looks: [_light, _small]);
  _screen('favourites', '/favorites', _World.new, looks: [_light, _small]);
  _screen('favourites-empty', '/favorites', () => _World(favourite: false), looks: [_light, _small]);
  _screen('help', '/help', _World.new, act: (t, look) async {
    await t.tap(find.text('How do I cancel?'));
    await _wait(t);
    await _down2(t, 700);
    await _shot(t, 'help-2', look);
  });
  _screen('privacy', '/privacy', _World.new, act: (t, look) async {
    await _down2(t, 700);
    await _shot(t, 'privacy-2', look);
  });
  _screen('about', '/about', _World.new, looks: [_light, _small]);
  _screen('not-found', '/nowhere', _World.new, looks: [more, _small]);

  // Referenced so a renamed part of the kit breaks here, not on a phone.
  test('the shared parts are there', () {
    expect([showAddAddressSheet, showCartSheet, FestivalBanner.new], hasLength(3));
  });
}
