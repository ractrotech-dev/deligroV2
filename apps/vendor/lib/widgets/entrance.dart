import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/widgets.dart';

/// The rows a list has already brought in. A row fades in once: on the first
/// load, one just after another, or by itself when it arrives later. Scrolling
/// away and back doesn't replay it, and rows further down simply appear.
class Entrances {
  final _seen = <String>{};
  bool _started = false;
  bool _loaded = false;

  /// Past the kit's last animated place.
  static const _still = 99;

  Widget row(String id, int index, Widget child) {
    if (!_started) {
      _started = true;
      WidgetsBinding.instance.addPostFrameCallback((_) => _loaded = true);
    }
    final fresh = _seen.add(id) && index < 8;
    return FadeRise(key: ValueKey(id), index: !fresh ? _still : (_loaded ? 0 : index), child: child);
  }
}
