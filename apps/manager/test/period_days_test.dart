import 'package:deligro_manager/core/format.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test("a settlement's days read as days, whatever form the server sends", () {
    // India midnights: the end is the midnight after the last day.
    expect(periodDays('2026-12-23T00:00:00+05:30', '2026-12-24T00:00:00+05:30'), '23 Dec 2026');
    expect(periodDays('2026-12-15T18:30:00Z', '2026-12-22T18:30:00Z'), '16 – 22 Dec 2026');
    // Plain dates: the last one is included.
    expect(periodDays('2026-11-28', '2026-12-04'), '28 Nov – 4 Dec 2026');
    expect(periodDays('2026-12-28', '2027-01-03'), '28 Dec 2026 – 3 Jan 2027');
    expect(periodDays('2026-12-23', '2026-12-23'), '23 Dec 2026');
    expect(periodDays(null, '2026-12-20'), '20 Dec 2026');
    expect(periodDays(null, null), '—');
  });

  test('one order is not "1 orders"', () {
    expect(counted(1, 'order'), '1 order');
    expect(counted(1200, 'order'), '1,200 orders');
    expect(counted(1, 'dish', 'dishes'), '1 dish');
    expect(counted(0, 'dish', 'dishes'), '0 dishes');
  });
}
