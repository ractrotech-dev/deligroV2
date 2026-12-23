import 'package:supabase_flutter/supabase_flutter.dart';

import '../models/banner.dart';
import 'campaign_repository.dart';
import '../models/restaurant.dart';
import '../models/settings.dart';
import '../models/weather.dart';

/// Public catalog reads, straight from Supabase under RLS (anon or the
/// customer's JWT). `restaurants` is granted per column (migration 0024) —
/// only select columns listed here, never `*`.
class CatalogRepository {
  CatalogRepository(this._db);
  final SupabaseClient _db;

  static const _cols =
      'id, slug, name, tagline, is_open, image_url, accent_tint, cuisines, '
      'rating, rating_count, eta_min, eta_max, price_tier, cost_for_two, '
      'lat, lng, address, prep_minutes, busy_until, busy_extra_minutes, '
      'offer_expires_at, offer, promoted, sort_position, opening_time';
  static const _menu =
      'menu_items(id, external_id, name, description, price, discount_price, '
      'veg, available, category, image_url, popular, bestseller)';

  /// The menu with 0062's schedule, stock, sizes and add-ons embedded.
  static const _menuFull =
      'menu_items(id, external_id, name, description, price, discount_price, '
      'veg, available, category, image_url, popular, bestseller, '
      'stock_qty, available_days, available_from, available_to, '
      'menu_item_variants(id, name, price, available, sort_order), '
      'menu_item_addon_groups(id, name, min_select, max_select, sort_order, '
      'menu_item_addons(id, name, price, available, sort_order)))';

  /// Null until asked; false once the database is known to predate 0062
  /// (PostgREST: 42703 missing column, PGRST200 unknown relationship,
  /// PGRST202 unknown function), so the app stops asking.
  static bool? _has0062;

  static bool _missingSchema(Object e) =>
      e is PostgrestException && const {'42703', 'PGRST200', 'PGRST202'}.contains(e.code);

  /// Runs [full] while 0062 may exist, else (or on its "missing" answer) [plain].
  Future<T> _with0062<T>(Future<T> Function() full, Future<T> Function() plain) async {
    if (_has0062 == false) return plain();
    try {
      final out = await full();
      _has0062 = true;
      return out;
    } catch (e) {
      if (!_missingSchema(e)) rethrow;
      _has0062 = false;
      return plain();
    }
  }

  /// restaurant_open_statuses: why each shop is or isn't taking orders now.
  /// Empty before 0062 (the app then trusts `is_open`).
  Future<Map<String, String>> _statuses(List<String> ids) async {
    if (ids.isEmpty || _has0062 == false) return const {};
    try {
      final rows = await _db.rpc('restaurant_open_statuses', params: {'p_ids': ids}) as List;
      return {for (final r in rows) '${r['restaurant_id']}': '${r['status']}'};
    } catch (e) {
      if (_missingSchema(e)) _has0062 = false;
      return const {};
    }
  }

  // Popularity rules from src/lib/popularity.ts.
  static const _popularityDays = 30;
  static const _popularLimit = 8;
  static const _minRanked = 3;

  /// Approved shops: promoted first, then by name, with admin-pinned slots
  /// floated to the top in slot order (as listRestaurantsFromDb does).
  ///
  /// Live featured-store campaigns (0160) hold their slots ahead of the pins,
  /// decided by the server from each campaign's window.
  Future<List<Restaurant>> listRestaurants({bool withMenu = false, LivePlacements placements = LivePlacements.empty}) async {
    Future<List<Map<String, dynamic>>> query(String menu) => _db
        .from('restaurants')
        .select(withMenu ? '$_cols, $menu' : _cols)
        .eq('approved', true)
        .order('promoted', ascending: false)
        .order('name');
    final rows = withMenu ? await _with0062(() => query(_menuFull), () => query(_menu)) : await query(_menu);
    final (statuses, weather) = await (_statuses([for (final r in rows) '${r['id']}']), shopWeather()).wait;
    final list = [
      for (final r in rows) Restaurant.fromRow(r, status: statuses['${r['id']}'], weatherMinutes: weather['${r['id']}'] ?? 0),
    ];
    final positions = effectivePositions(
      {for (final r in list) if (r.sortPosition != null) r.id: r.sortPosition!},
      {for (final e in placements.featured.entries) e.key: e.value.slot},
    );
    final pinned = list.where((r) => positions.containsKey(r.id)).toList()
      ..sort((a, b) => positions[a.id]!.compareTo(positions[b.id]!));
    return [...pinned, ...list.where((r) => !positions.containsKey(r.id))];
  }

  /// A few dishes with photos for the swipeable restaurant card: the ones the
  /// kitchen marked popular first, then the rest. Only what the card shows is
  /// asked for, and only dishes that can be ordered right now.
  Future<List<MenuItem>> dishPreview(String restaurantId, {int limit = 6}) async {
    final rows = await _db
        .from('menu_items')
        .select('id, external_id, name, description, price, discount_price, veg, available, category, image_url, popular, bestseller')
        .eq('restaurant_id', restaurantId)
        .eq('available', true)
        .not('image_url', 'is', null)
        .limit(24);
    final items = [for (final r in rows) MenuItem.fromRow(Map<String, dynamic>.from(r))]
        .where((m) => m.image != null && m.offered)
        .toList();
    // Stable: popular dishes lead, the kitchen's own order is kept within each group.
    final popular = items.where((m) => m.popular);
    final rest = items.where((m) => !m.popular);
    return [...popular, ...rest].take(limit).toList();
  }

  Future<Restaurant?> restaurant(String slug) async {
    Future<Map<String, dynamic>?> query(String menu) =>
        _db.from('restaurants').select('$_cols, $menu').eq('slug', slug).eq('approved', true).maybeSingle();
    final row = await _with0062(() => query(_menuFull), () => query(_menu));
    if (row == null) return null;
    final id = '${row['id']}';
    final (top, statuses, weather) = await (_topSellers(id), _statuses([id]), shopWeather()).wait;
    return Restaurant.fromRow(row, topSellers: top, status: statuses[id], weatherMinutes: weather[id] ?? 0);
  }

  /// Ranked by units sold when there's enough history; null = fall back to
  /// the hand-picked flags.
  Future<Set<String>?> _topSellers(String restaurantId) async {
    try {
      final rows = await _db.rpc('menu_item_popularity', params: {
        'p_restaurant_id': restaurantId,
        'p_days': _popularityDays,
      }) as List;
      final units = <String, num>{
        for (final r in rows)
          if ((r['units'] as num? ?? 0) > 0) '${r['menu_item_id']}': r['units'] as num,
      };
      if (units.length < _minRanked) return null;
      final sorted = units.entries.toList()..sort((a, b) => b.value.compareTo(a.value));
      return sorted.take(_popularLimit).map((e) => e.key).toSet();
    } catch (_) {
      return null;
    }
  }

  /// Shops in a zone with rain or a storm now, and the minutes it adds (0178).
  /// Empty when every zone is clear, or before 0178 is applied.
  Future<Map<String, int>> shopWeather() async {
    try {
      final rows = await _db.rpc('shop_weather_minutes') as List;
      return {for (final r in rows.cast<Map>()) '${r['restaurant_id']}': (r['extra_minutes'] as num?)?.toInt() ?? 0};
    } catch (_) {
      return const {};
    }
  }

  /// Zones with weather now, for the home banner (0178). Empty on any failure.
  Future<List<ZoneWeather>> weatherNow() async {
    try {
      final rows = await _db.rpc('zone_weather_now') as List;
      return [for (final r in rows.cast<Map>()) ZoneWeather.fromRow(Map<String, dynamic>.from(r))];
    } catch (_) {
      return const [];
    }
  }

  Future<PlatformSettings> settings() async {
    Future<Map<String, dynamic>?> read(String columns) =>
        _db.from('platform_settings').select(columns).eq('id', true).maybeSingle();
    Map<String, dynamic>? row;
    try {
      row = await read(PlatformSettings.columnsWithTaxRule);
    } on PostgrestException catch (e) {
      // 42703: no such column, a database without migration 0214. The rest is still there.
      if (e.code != '42703') rethrow;
      row = await read(PlatformSettings.columns);
    }
    return row == null ? PlatformSettings.defaults : PlatformSettings.fromRow(row);
  }

  /// The company's own documents, when an admin has published them (Admin → Settings). Null for
  /// one that isn't there: nobody is asked to agree to a text that doesn't exist.
  Future<({String? terms, String? privacy})> legalLinks() async {
    String? https(Object? v) {
      final uri = v is String ? Uri.tryParse(v.trim()) : null;
      return uri != null && uri.scheme == 'https' && uri.host.isNotEmpty ? uri.toString() : null;
    }

    try {
      final row = await _db.from('platform_settings').select('terms_url, privacy_policy_url').eq('id', true).maybeSingle();
      return (terms: https(row?['terms_url']), privacy: https(row?['privacy_policy_url']));
    } catch (_) {
      return (terms: null, privacy: null);
    }
  }

  /// RLS only returns live, in-window campaigns.
  Future<List<PromoBanner>> banners(String placement) async {
    final rows = await _db
        .from('banners')
        .select(PromoBanner.columns)
        .contains('placements', [placement])
        .order('priority', ascending: false)
        .order('display_order');
    return _withLiveShops([for (final r in rows) PromoBanner.fromRow(r)]);
  }

  /// Drops a banner whose shop has no page to open, as the website does
  /// (withLiveShops in src/lib/data-access/banners.ts). It would promise an offer
  /// and then lead to "not found". Also when the check itself fails.
  Future<List<PromoBanner>> _withLiveShops(List<PromoBanner> banners) async {
    final slugs = [
      for (final b in banners)
        if (b.shopSlug != null) b.shopSlug!,
    ];
    if (slugs.isEmpty) return banners;
    Set<String> live;
    try {
      final rows = await _db.from('restaurants').select('slug').inFilter('slug', slugs).eq('approved', true);
      live = {for (final r in rows) '${r['slug']}'};
    } catch (_) {
      live = const {};
    }
    return [
      for (final b in banners)
        if (b.shopSlug == null || live.contains(b.shopSlug)) b,
    ];
  }

  /// Operator replacements for the category tile photos (migration 0037).
  Future<Map<String, String>> categoryImages() async {
    try {
      final rows = await _db.from('category_images').select('id, image_url');
      return {
        for (final r in rows)
          if (r['image_url'] != null) '${r['id']}': '${r['image_url']}',
      };
    } catch (_) {
      return const {};
    }
  }
}
