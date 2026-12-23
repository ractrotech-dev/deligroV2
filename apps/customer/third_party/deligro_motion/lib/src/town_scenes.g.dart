// Written by art/render.cjs from art/town.js. Do not edit.
part of 'town.dart';

const _scenes = <String, TownScene>{
  'christmas': TownScene._('christmas', sky: [Color(0xFF0B2A33), Color(0xFF2A6F63)], ink: Color(0xFFFFFFFF), night: true),
  'new-year': TownScene._('new-year', sky: [Color(0xFF120F3A), Color(0xFF54348F)], ink: Color(0xFFFFFFFF), night: true),
  'makar-sankranti': TownScene._('makar-sankranti', sky: [Color(0xFFFFC04A), Color(0xFFFFF3D3)], ink: Color(0xFF4A1F06), night: false),
  'republic-day': TownScene._('republic-day', sky: [Color(0xFF6FB1E2), Color(0xFFE6F2F9)], ink: Color(0xFF12203F), night: false),
  'holi': TownScene._('holi', sky: [Color(0xFFFFF1CF), Color(0xFFFFE1EE)], ink: Color(0xFF4A0F3A), night: false),
  'eid': TownScene._('eid', sky: [Color(0xFF052C39), Color(0xFF1B7D79)], ink: Color(0xFFFFFFFF), night: true),
  'diwali': TownScene._('diwali', sky: [Color(0xFF24103F), Color(0xFF95355A)], ink: Color(0xFFFFF3D6), night: true),
  'monsoon': TownScene._('monsoon', sky: [Color(0xFF1F4357), Color(0xFF4A7787)], ink: Color(0xFFFFFFFF), night: true),
  'independence-day': TownScene._('independence-day', sky: [Color(0xFF7FC0EA), Color(0xFFF1F7FA)], ink: Color(0xFF12203F), night: false),
  'hareli': TownScene._('hareli', sky: [Color(0xFFB5DB7A), Color(0xFFF3F8D8)], ink: Color(0xFF1D3A12), night: false),
  'raksha-bandhan': TownScene._('raksha-bandhan', sky: [Color(0xFFFFC2C9), Color(0xFFFFF1E6)], ink: Color(0xFF5A0F2C), night: false),
  'janmashtami': TownScene._('janmashtami', sky: [Color(0xFF0B1F52), Color(0xFF2F6FB0)], ink: Color(0xFFFFFFFF), night: true),
  'ganesh-chaturthi': TownScene._('ganesh-chaturthi', sky: [Color(0xFFFFB347), Color(0xFFFFEECB)], ink: Color(0xFF4D1A04), night: false),
  'navratri-dussehra': TownScene._('navratri-dussehra', sky: [Color(0xFF3B0D4A), Color(0xFFB03A6A)], ink: Color(0xFFFFFFFF), night: true),
  'winter': TownScene._('winter', sky: [Color(0xFF233A63), Color(0xFF5F6F99)], ink: Color(0xFFFFFFFF), night: true),
  'summer': TownScene._('summer', sky: [Color(0xFF58C4D8), Color(0xFFFDF3C9)], ink: Color(0xFF0C2C36), night: false),
  'custom': TownScene._('custom', sky: [Color(0xFFFFC48C), Color(0xFFFFF4E6)], ink: Color(0xFF3A1604), night: false),
};
