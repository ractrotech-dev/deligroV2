import 'package:intl/intl.dart';

final _inr = NumberFormat.decimalPattern('en_IN');

/// ₹1,23,456 — whole rupees, Indian grouping (formatINR on the web).
String rupees(num amount) => '₹${_inr.format(amount.round())}';

/// "Today, 8:24 PM" / "Yesterday, 1:05 PM" / "12 Oct, 7:40 PM".
String placedAt(DateTime? at) {
  if (at == null) return '';
  final local = at.toLocal();
  final now = DateTime.now();
  final day = DateTime(local.year, local.month, local.day);
  final today = DateTime(now.year, now.month, now.day);
  final time = DateFormat('h:mm a').format(local);
  final diff = today.difference(day).inDays;
  if (diff == 0) return 'Today, $time';
  if (diff == 1) return 'Yesterday, $time';
  final date = DateFormat(local.year == now.year ? 'd MMM' : 'd MMM y').format(local);
  return '$date, $time';
}

/// "12 min late", "3 h late", "2 days late".
String lateness(int minutes) {
  final m = minutes < 0 ? 0 : minutes;
  if (m < 60) return '$m min late';
  if (m < 60 * 24) return '${(m / 60).round()} h late';
  final d = (m / (60 * 24)).round();
  return '$d ${d == 1 ? 'day' : 'days'} late';
}

String etaBand(int min, int max) => min == max ? '$min min' : '$min–$max min';

String distance(double km) =>
    km < 1 ? '${(km * 1000).round()} m' : '${km.toStringAsFixed(km < 10 ? 1 : 0)} km';

/// 1,23,456 — a count in Indian grouping.
String count(num n) => _inr.format(n.round());

/// "1 order", "12 orders".
String counted(num n, String one, [String? many]) => '${count(n)} ${n.round() == 1 ? one : many ?? '${one}s'}';

/// Today's date in India (IST, UTC+5:30), as a local date with no time. The
/// business — and the server's "today", and every range limit it checks —
/// runs on India time whatever the phone's own time zone is set to.
DateTime istToday([DateTime? now]) {
  final ist = (now ?? DateTime.now()).toUtc().add(const Duration(hours: 5, minutes: 30));
  return DateTime(ist.year, ist.month, ist.day);
}

final _inrPaise = NumberFormat('#,##,##0.00', 'en_IN');

/// ₹12,500.50 — rider money keeps its paise (the rider ledger is
/// numeric(10,2)); a negative reads −₹200.00.
String rupeesPaise(num amount) => '${amount < 0 ? '−' : ''}₹${_inrPaise.format(amount.abs())}';

/// Rider money without trailing zero paise: ₹24,000 but ₹48,000.50.
String rupeesFlex(num amount) =>
    amount == amount.roundToDouble() ? '${amount < 0 ? '−' : ''}${rupees(amount.abs())}' : rupeesPaise(amount);

/// −₹177 / ₹905 — whole rupees with a real minus sign, for amounts that can
/// go either way (a settlement line, a reconciliation difference).
String rupeesSigned(num amount) => amount < 0 ? '−${rupees(amount.abs())}' : rupees(amount);

/// A settlement's days: "23 Dec 2026", "16 – 22 Dec 2026", "28 Dec 2026 – 3 Jan
/// 2027". The server sends either plain dates (the last one included) or India
/// midnights, where the end is the midnight after the last day.
String periodDays(String? start, String? end) {
  DateTime? day(String? raw, {bool isEnd = false}) {
    final at = raw == null ? null : DateTime.tryParse(raw);
    if (at == null) return null;
    if (!raw!.contains('T') && !raw.contains(':')) return DateTime(at.year, at.month, at.day);
    final ist = at.toUtc().add(const Duration(hours: 5, minutes: 30));
    return DateTime(ist.year, ist.month, ist.day - (isEnd && ist.hour == 0 && ist.minute == 0 ? 1 : 0));
  }

  final from = day(start), to = day(end, isEnd: true);
  final full = DateFormat('d MMM y');
  if (from == null && to == null) return '—';
  if (from == null || to == null || !from.isBefore(to)) return full.format(from ?? to!);
  if (from.year != to.year) return '${full.format(from)} – ${full.format(to)}';
  final short = DateFormat(from.month == to.month ? 'd' : 'd MMM').format(from);
  return '$short – ${full.format(to)}';
}
