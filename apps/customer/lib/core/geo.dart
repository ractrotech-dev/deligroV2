import 'dart:math';

/// The Bemetara launch centre (src/lib/location/pinned.ts). Used when the
/// customer has no location yet — the same origin the website falls back to.
const pinnedLat = 21.7157;
const pinnedLng = 81.5335;
const pinnedLabel = 'Bemetara';

/// Inside the delivery circle around Bemetara, or no limit set (`radiusKm` 0). The
/// same straight-line rule the server refuses with (src/lib/geo/service-area.ts).
bool insideDeliveryArea(double lat, double lng, double radiusKm) =>
    !(radiusKm > 0) || haversineKm(pinnedLat, pinnedLng, lat, lng) <= radiusKm;

/// Km of map kept around the circle, so a door on its edge can still be centred.
const _mapMarginKm = 2.0;
const _kmPerDegree = 111.195;

typedef AreaBox = ({double north, double south, double east, double west});

/// What an address map may show: the box around the delivery circle.
AreaBox deliveryAreaBox(double radiusKm, {double marginKm = _mapMarginKm}) {
  final dLat = (radiusKm + marginKm) / _kmPerDegree;
  final dLng = dLat / cos(pinnedLat * pi / 180);
  return (north: pinnedLat + dLat, south: pinnedLat - dLat, east: pinnedLng + dLng, west: pinnedLng - dLng);
}

/// The delivery circle as a ring of `(lat, lng)`.
List<(double, double)> deliveryAreaCircle(double radiusKm) {
  final dLat = radiusKm / _kmPerDegree;
  final dLng = dLat / cos(pinnedLat * pi / 180);
  return [
    for (var i = 0; i < 72; i++) (pinnedLat + dLat * cos(i * pi / 36), pinnedLng + dLng * sin(i * pi / 36)),
  ];
}

/// The furthest out a [width] x [height] map can zoom with nothing but [box] on it.
double minZoomInside(AreaBox box, double width, double height) {
  double mercator(double lat) => log(tan(pi / 4 + lat * pi / 360)) / (2 * pi);
  final w = width / (256 * (box.east - box.west) / 360);
  final h = height / (256 * (mercator(box.north) - mercator(box.south)));
  return log(max(w, h)) / ln2 + 0.01;
}

/// The point as far along [path] as [current] is along the straight line from the
/// path's start to its end, by distance. The server's estimated rider pin sits on that
/// straight line; this puts it on the road. A real GPS fix is never moved.
/// The website does the same (src/lib/tracking/route-path.ts).
(double, double) alongPath(List<(double, double)> path, (double, double) current,
    {required (double, double) from, required (double, double) to}) {
  double km((double, double) a, (double, double) b) => haversineKm(a.$1, a.$2, b.$1, b.$2);
  final line = km(from, to);
  if (path.length < 2 || line <= 0) return current;
  var total = 0.0;
  for (var i = 1; i < path.length; i++) {
    total += km(path[i - 1], path[i]);
  }
  var left = (km(from, current) / line).clamp(0.0, 1.0) * total;
  for (var i = 1; i < path.length; i++) {
    final a = path[i - 1], b = path[i];
    final step = km(a, b);
    if (left <= step && step > 0) {
      final f = left / step;
      return (a.$1 + (b.$1 - a.$1) * f, a.$2 + (b.$2 - a.$2) * f);
    }
    left -= step;
  }
  return path.last;
}

double haversineKm(double lat1, double lng1, double lat2, double lng2) {
  const r = 6371.0;
  double rad(double d) => d * pi / 180;
  final dLat = rad(lat2 - lat1);
  final dLng = rad(lng2 - lng1);
  final a = sin(dLat / 2) * sin(dLat / 2) +
      cos(rad(lat1)) * cos(rad(lat2)) * sin(dLng / 2) * sin(dLng / 2);
  return 2 * r * asin(sqrt(a));
}
