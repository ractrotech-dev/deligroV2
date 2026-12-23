import 'dart:convert';

import 'package:flutter/material.dart';

import 'festival_calendar.dart';

/// What falls, rises or twinkles over Home. An unknown name from the server is [none].
enum FestivalMotion { none, sparkle, snow, petals, colours, confetti, rain, lanterns }

/// The small pattern drawn on the greeting. An unknown name is [none].
enum FestivalMotif { none, star, snowflake, flower, drop, lamp, leaf, kite, moon }

/// The seven colours a festival may change. Success, error, warning and veg
/// colours are deliberately not here.
@immutable
class FestivalPalette {
  const FestivalPalette({
    required this.accent,
    required this.accentSoft,
    required this.accentInk,
    required this.onAccent,
    required this.bannerFrom,
    required this.bannerTo,
    required this.onBanner,
  });

  final Color accent;
  final Color accentSoft;
  final Color accentInk;
  final Color onAccent;
  final Color bannerFrom;
  final Color bannerTo;
  final Color onBanner;

  /// Null when any colour is missing or malformed: half a palette is worse than none.
  static FestivalPalette? tryParse(Object? json) {
    if (json is! Map) return null;
    final accent = _hex(json['accent']);
    final accentSoft = _hex(json['accentSoft']);
    final accentInk = _hex(json['accentInk']);
    final onAccent = _hex(json['onAccent']);
    final bannerFrom = _hex(json['bannerFrom']);
    final bannerTo = _hex(json['bannerTo']);
    final onBanner = _hex(json['onBanner']);
    if (accent == null ||
        accentSoft == null ||
        accentInk == null ||
        onAccent == null ||
        bannerFrom == null ||
        bannerTo == null ||
        onBanner == null) {
      return null;
    }
    return FestivalPalette(
      accent: accent,
      accentSoft: accentSoft,
      accentInk: accentInk,
      onAccent: onAccent,
      bannerFrom: bannerFrom,
      bannerTo: bannerTo,
      onBanner: onBanner,
    );
  }

  static final _hexPattern = RegExp(r'^#[0-9a-fA-F]{6}$');

  static Color? _hex(Object? v) =>
      v is String && _hexPattern.hasMatch(v) ? Color(int.parse('FF${v.substring(1)}', radix: 16)) : null;
}

/// One running festival, as `GET /api/festival` sends it.
@immutable
class Festival {
  const Festival({
    required this.id,
    required this.key,
    required this.name,
    required this.startsAt,
    required this.endsAt,
    required this.title,
    required this.subtitle,
    required this.motion,
    required this.motif,
    required this.full,
    required this.light,
    required this.dark,
  });

  final String id;

  /// Which festival it is (christmas, holi, …): picks the drawing.
  final String key;
  final String name;
  final DateTime startsAt;
  final DateTime endsAt;
  final String title;
  final String subtitle;
  final FestivalMotion motion;
  final FestivalMotif motif;

  /// "Full" animation rather than "calm".
  final bool full;
  final FestivalPalette light;
  final FestivalPalette dark;

  FestivalPalette palette(Brightness b) => b == Brightness.light ? light : dark;

  /// A phone that kept the last answer must not celebrate after the festival ends.
  bool isRunning(DateTime now) => !now.isBefore(startsAt) && now.isBefore(endsAt);

  /// Null for anything that isn't a complete festival.
  static Festival? tryParse(Object? json) {
    if (json is! Map) return null;
    final starts = DateTime.tryParse('${json['startsAt']}');
    final ends = DateTime.tryParse('${json['endsAt']}');
    final light = FestivalPalette.tryParse(json['light']);
    final dark = FestivalPalette.tryParse(json['dark']);
    final id = json['id'];
    if (id is! String || starts == null || ends == null || light == null || dark == null) return null;
    final greeting = json['greeting'];
    String text(String key) => greeting is Map && greeting[key] is String ? (greeting[key] as String).trim() : '';
    return Festival(
      id: id,
      key: json['key'] is String ? json['key'] as String : '',
      name: json['name'] is String ? json['name'] as String : '',
      startsAt: starts,
      endsAt: ends,
      title: text('title'),
      subtitle: text('subtitle'),
      motion: FestivalMotion.values.asNameMap()[json['motion']] ?? FestivalMotion.none,
      motif: FestivalMotif.values.asNameMap()[json['motif']] ?? FestivalMotif.none,
      full: json['intensity'] == 'full',
      light: light,
      dark: dark,
    );
  }
}

/// Holds the running festival and keeps the last answer on the phone, so the
/// theme is right from the first frame and survives a lost connection.
///
/// Never throws: every failure keeps what is there, and what is there expires by
/// itself. [fetch] returns the route's JSON body.
///
/// Until the website has answered once, [calendar] decides.
class FestivalStore extends ValueNotifier<Festival?> {
  FestivalStore({
    required Future<Map<String, dynamic>> Function() fetch,
    required String? Function() readCache,
    required void Function(String) writeCache,
    DateTime Function() now = DateTime.now,
  })  : _fetch = fetch,
        _writeCache = writeCache,
        _now = now,
        super(null) {
    final cached = readCache();
    if (cached != null) {
      try {
        _last = Festival.tryParse(jsonDecode(cached));
        _answered = true;
      } catch (_) {
        // Damaged storage: as if nothing was ever kept.
      }
    }
    value = _current();
  }

  /// The app's own calendar. Tests replace it, or their look would follow the date.
  static Festival? Function(DateTime now) calendar = builtInFestival;

  final Future<Map<String, dynamic>> Function() _fetch;
  final void Function(String) _writeCache;
  final DateTime Function() _now;
  Festival? _last;

  /// The website has answered on this phone, now or before. "None" is an answer.
  bool _answered = false;
  bool _disposed = false;

  Festival? _current() {
    final f = _answered ? _last : calendar(_now());
    return f != null && f.isRunning(_now()) ? f : null;
  }

  /// On start and each time the app comes back to the front.
  Future<void> refresh() async {
    // First what the clock alone can tell: a festival that ended while away.
    _publish();
    try {
      final body = await _fetch();
      if (!body.containsKey('festival')) return;
      final raw = body['festival'];
      _last = Festival.tryParse(raw);
      _answered = true;
      _writeCache(jsonEncode(_last == null ? null : raw));
      _publish();
    } catch (_) {
      // Offline, or the website has no such route yet: keep the last answer.
    }
  }

  void _publish() {
    if (_disposed) return;
    final next = _current();
    // Unchanged content must not rebuild the whole app theme.
    if (next?.id == value?.id && _same(next, value)) return;
    value = next;
  }

  static bool _same(Festival? a, Festival? b) {
    if (a == null || b == null) return a == null && b == null;
    return a.key == b.key &&
        a.title == b.title &&
        a.subtitle == b.subtitle &&
        a.motion == b.motion &&
        a.motif == b.motif &&
        a.full == b.full &&
        a.endsAt == b.endsAt &&
        a.light.accent == b.light.accent &&
        a.light.accentSoft == b.light.accentSoft &&
        a.light.accentInk == b.light.accentInk &&
        a.light.onAccent == b.light.onAccent &&
        a.light.bannerFrom == b.light.bannerFrom &&
        a.light.bannerTo == b.light.bannerTo &&
        a.light.onBanner == b.light.onBanner &&
        a.dark.accent == b.dark.accent &&
        a.dark.accentSoft == b.dark.accentSoft &&
        a.dark.accentInk == b.dark.accentInk &&
        a.dark.onAccent == b.dark.onAccent &&
        a.dark.bannerFrom == b.dark.bannerFrom &&
        a.dark.bannerTo == b.dark.bannerTo &&
        a.dark.onBanner == b.dark.onBanner;
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
