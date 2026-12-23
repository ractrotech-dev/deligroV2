import 'package:flutter/painting.dart';

import 'festival.dart';

/// The festivals that fall on the same date every year, carried in the app.
///
/// Used only until this phone has once heard from `GET /api/festival`. From then
/// on the Developer panel decides, also when its answer is "no festival".
/// Colours and words are those of src/lib/festival/catalog.ts.
Festival? builtInFestival(DateTime now) {
  final year = now.toUtc().add(_india).year;
  for (final d in _days) {
    // Last year too: New Year runs over the turn of the year.
    for (final y in [year, year - 1]) {
      final f = d.inYear(y);
      if (f.isRunning(now)) return f;
    }
  }
  return null;
}

const _india = Duration(hours: 5, minutes: 30);

class _Day {
  const _Day(this.key, this.name, this.first, this.last, this.title, this.subtitle, this.motion, this.motif, this.full, this.light, this.dark);

  final String key, name, title, subtitle;

  /// Month and day, India time. The last day is included.
  final (int, int) first, last;
  final FestivalMotion motion;
  final FestivalMotif motif;
  final bool full;
  final FestivalPalette light, dark;

  Festival inYear(int y) => Festival(
        id: 'built-in-$key-$y',
        key: key,
        name: name,
        startsAt: DateTime.utc(y, first.$1, first.$2).subtract(_india),
        endsAt: DateTime.utc(last.$1 < first.$1 ? y + 1 : y, last.$1, last.$2 + 1).subtract(_india),
        title: title,
        subtitle: subtitle,
        motion: motion,
        motif: motif,
        full: full,
        light: light,
        dark: dark,
      );
}

const _days = [
  _Day(
    'christmas', 'Christmas', (12, 23), (12, 26),
    'Merry Christmas', 'Cakes, treats and warm meals, delivered',
    FestivalMotion.snow, FestivalMotif.snowflake, false,
    FestivalPalette(accent: Color(0xFFA3203F), accentSoft: Color(0xFFFBE6EA), accentInk: Color(0xFF8C1833), onAccent: Color(0xFFFFFFFF), bannerFrom: Color(0xFF8C1833), bannerTo: Color(0xFF1C4B3C), onBanner: Color(0xFFFFFFFF)),
    FestivalPalette(accent: Color(0xFFF0829A), accentSoft: Color(0xFF44161F), accentInk: Color(0xFFF9A3B5), onAccent: Color(0xFF2E060F), bannerFrom: Color(0xFF6E1329), bannerTo: Color(0xFF143A2E), onBanner: Color(0xFFFFFFFF)),
  ),
  _Day(
    'new-year', 'New Year', (12, 31), (1, 2),
    'Happy New Year', 'Start the year with good food',
    FestivalMotion.sparkle, FestivalMotif.star, true,
    FestivalPalette(accent: Color(0xFF4A3FB5), accentSoft: Color(0xFFEAE8FB), accentInk: Color(0xFF3F35A0), onAccent: Color(0xFFFFFFFF), bannerFrom: Color(0xFF241E66), bannerTo: Color(0xFF5B3FA8), onBanner: Color(0xFFFFFFFF)),
    FestivalPalette(accent: Color(0xFFA79DFF), accentSoft: Color(0xFF28224F), accentInk: Color(0xFFBDB5FF), onAccent: Color(0xFF130D38), bannerFrom: Color(0xFF1F1A57), bannerTo: Color(0xFF4A3390), onBanner: Color(0xFFFFFFFF)),
  ),
  _Day(
    'makar-sankranti', 'Makar Sankranti', (1, 13), (1, 15),
    'Happy Makar Sankranti', 'Kites up, sweets on the way',
    FestivalMotion.confetti, FestivalMotif.kite, false,
    FestivalPalette(accent: Color(0xFF0B72A8), accentSoft: Color(0xFFE0F1FA), accentInk: Color(0xFF085D8A), onAccent: Color(0xFFFFFFFF), bannerFrom: Color(0xFF0A6A9C), bannerTo: Color(0xFF1B4F8F), onBanner: Color(0xFFFFFFFF)),
    FestivalPalette(accent: Color(0xFF5CBBEA), accentSoft: Color(0xFF10324A), accentInk: Color(0xFF84CDF2), onAccent: Color(0xFF04202F), bannerFrom: Color(0xFF0B5880), bannerTo: Color(0xFF1A4278), onBanner: Color(0xFFFFFFFF)),
  ),
  _Day(
    'republic-day', 'Republic Day', (1, 25), (1, 26),
    'Happy Republic Day', 'Celebrate with your favourite food',
    FestivalMotion.confetti, FestivalMotif.flower, false,
    FestivalPalette(accent: Color(0xFFF0802A), accentSoft: Color(0xFFFDECDC), accentInk: Color(0xFF97480A), onAccent: Color(0xFF2A1305), bannerFrom: Color(0xFFFFB066), bannerTo: Color(0xFFA9D8AB), onBanner: Color(0xFF12203F)),
    FestivalPalette(accent: Color(0xFFFF9A4D), accentSoft: Color(0xFF4A2A12), accentInk: Color(0xFFFFB478), onAccent: Color(0xFF2A1305), bannerFrom: Color(0xFFF59A4A), bannerTo: Color(0xFF86C08B), onBanner: Color(0xFF12203F)),
  ),
  _Day(
    'independence-day', 'Independence Day', (8, 14), (8, 15),
    'Happy Independence Day', 'Celebrate with your favourite food',
    FestivalMotion.confetti, FestivalMotif.kite, true,
    FestivalPalette(accent: Color(0xFFEE7A1E), accentSoft: Color(0xFFFDEADB), accentInk: Color(0xFF96450A), onAccent: Color(0xFF2A1305), bannerFrom: Color(0xFFFFB066), bannerTo: Color(0xFFA9D8AB), onBanner: Color(0xFF12203F)),
    FestivalPalette(accent: Color(0xFFFF954A), accentSoft: Color(0xFF4A2911), accentInk: Color(0xFFFFB077), onAccent: Color(0xFF2A1305), bannerFrom: Color(0xFFF59A4A), bannerTo: Color(0xFF86C08B), onBanner: Color(0xFF12203F)),
  ),
];
