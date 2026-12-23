import 'package:deligro_motion/deligro_motion.dart' show FadeRise;
import 'package:flutter/widgets.dart';

/// Lets the rows of a list fade in when the list first shows, and never again:
/// a lazy list builds a row each time it scrolls into view, and a rider
/// scrolling must find it there, not wait for it.
class Entrance {
  Entrance({this.arrivals = false});

  /// Also fade in rows that turn up later: a new offer, in a short list.
  final bool arrivals;
  final _seen = <Object>{};
  bool _open = false;

  /// [index] is the row's place, to start a little after the one above.
  /// [rise] 0 only fades: for rows with a button the rider may be reaching for.
  Widget wrap(Object id, int index, Widget child, {double rise = 12}) {
    if (_seen.isEmpty) WidgetsBinding.instance.addPostFrameCallback((_) => _open = true);
    final fades = _seen.add(id) && (arrivals || !_open);
    return FadeRise(key: ValueKey(id), index: fades ? index : _shown, rise: rise, child: child);
  }

  /// Past the last row that FadeRise animates: it simply appears.
  static const _shown = 99;
}
