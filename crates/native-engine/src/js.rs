// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The few JavaScript semantics the model index must reproduce byte for byte, because the browser's reader
//! (packages/engine-ifclite/src/reader.ts) builds the same index in TypeScript: `String(number)`, and the two text
//! helpers of packages/core/src/ifc-text.ts (`decodeIfc`, `ifcClassName`).

/// JavaScript's `Number.prototype.toString()` (ECMA-262 Number::toString, radix 10): the shortest digits that
/// round-trip, without an exponent from 1e-6 to 1e21.
pub fn number_to_string(v: f64) -> String {
    if v.is_nan() {
        return "NaN".into();
    }
    if v == 0.0 {
        return "0".into();
    }
    if v.is_infinite() {
        return if v > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    let sign = if v < 0.0 { "-" } else { "" };
    // Rust's `{:e}` is the shortest round-trip form too: "1.2345e-7" → digits "12345", exponent −7.
    let e = format!("{:e}", v.abs());
    let (mantissa, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().unwrap_or(0) + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let exp = if e >= 0 { format!("+{e}") } else { e.to_string() };
        if k == 1 { format!("{digits}e{exp}") } else { format!("{}.{}e{exp}", &digits[..1], &digits[1..]) }
    };
    format!("{sign}{body}")
}

fn hex_run(s: &[char], width: usize) -> usize {
    // How many whole `width`-digit hex groups start the slice.
    let mut n = 0;
    while n + width <= s.len() && s[n..n + width].iter().all(char::is_ascii_hexdigit) {
        n += width;
    }
    n
}

fn starts(s: &[char], at: usize, pat: &str) -> bool {
    let p: Vec<char> = pat.chars().collect();
    at + p.len() <= s.len() && s[at..at + p.len()] == p[..]
}

fn utf16(units: &[u16]) -> String {
    char::decode_utf16(units.iter().copied()).map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER)).collect()
}

/// `decodeIfc` of packages/core: the STEP escapes `\X2\…\X0\`, `\X4\…\X0\`, `\X\hh`, `\S\c` and `\\`, applied in
/// that order, each over the whole text (as the TS chain of `replace` calls does).
pub fn decode_ifc(s: &str) -> String {
    if !s.contains('\\') {
        return s.to_string();
    }
    // \X2\(hhhh)+\X0\
    let mut cur: Vec<char> = s.chars().collect();
    let mut out = Vec::with_capacity(cur.len());
    let mut i = 0;
    while i < cur.len() {
        if starts(&cur, i, "\\X2\\") {
            let n = hex_run(&cur[i + 4..], 4);
            if n > 0 && starts(&cur, i + 4 + n, "\\X0\\") {
                let units: Vec<u16> = cur[i + 4..i + 4 + n]
                    .chunks(4)
                    .map(|c| u16::from_str_radix(&c.iter().collect::<String>(), 16).unwrap_or(0))
                    .collect();
                out.extend(utf16(&units).chars());
                i += 4 + n + 4;
                continue;
            }
        }
        out.push(cur[i]);
        i += 1;
    }
    // \X4\(hhhhhhhh)+\X0\
    cur = std::mem::take(&mut out);
    i = 0;
    while i < cur.len() {
        if starts(&cur, i, "\\X4\\") {
            let n = hex_run(&cur[i + 4..], 8);
            if n > 0 && starts(&cur, i + 4 + n, "\\X0\\") {
                for c in cur[i + 4..i + 4 + n].chunks(8) {
                    let cp = u32::from_str_radix(&c.iter().collect::<String>(), 16).unwrap_or(0xFFFD);
                    out.push(char::from_u32(cp).unwrap_or(char::REPLACEMENT_CHARACTER));
                }
                i += 4 + n + 4;
                continue;
            }
        }
        out.push(cur[i]);
        i += 1;
    }
    // \X\hh (one byte, ISO 8859-1)
    cur = std::mem::take(&mut out);
    i = 0;
    while i < cur.len() {
        if starts(&cur, i, "\\X\\") && hex_run(&cur[i + 3..], 2) >= 2 {
            let h: String = cur[i + 3..i + 5].iter().collect();
            out.push(char::from_u32(u32::from_str_radix(&h, 16).unwrap_or(0)).unwrap_or('?'));
            i += 5;
            continue;
        }
        out.push(cur[i]);
        i += 1;
    }
    // \S\c (c + 128); JS works in UTF-16 code units, a char beyond the BMP is two units and only the first is shifted
    cur = std::mem::take(&mut out);
    i = 0;
    while i < cur.len() {
        if starts(&cur, i, "\\S\\") && i + 3 < cur.len() && !matches!(cur[i + 3], '\n' | '\r' | '\u{2028}' | '\u{2029}')
        {
            let c = cur[i + 3];
            let mut units = [0u16; 2];
            let enc = c.encode_utf16(&mut units);
            let mut shifted: Vec<u16> = enc.to_vec();
            shifted[0] = shifted[0].wrapping_add(128);
            out.extend(utf16(&shifted).chars());
            i += 4;
            continue;
        }
        out.push(cur[i]);
        i += 1;
    }
    // \\ → \
    cur = std::mem::take(&mut out);
    i = 0;
    while i < cur.len() {
        if cur[i] == '\\' && i + 1 < cur.len() && cur[i + 1] == '\\' {
            out.push('\\');
            i += 2;
            continue;
        }
        out.push(cur[i]);
        i += 1;
    }
    out.into_iter().collect()
}

/// The word list of `ifcClassName` (packages/core/src/ifc-text.ts), kept in the same order.
const WORDS: &[&str] = &[
    "Building",
    "Element",
    "Storey",
    "Standard",
    "Case",
    "Opening",
    "Window",
    "Door",
    "Space",
    "Slab",
    "Wall",
    "Roof",
    "Stair",
    "Flight",
    "Railing",
    "Column",
    "Beam",
    "Covering",
    "Curtain",
    "Plate",
    "Member",
    "Furnishing",
    "Furniture",
    "Proxy",
    "Site",
    "Project",
    "Duct",
    "Pipe",
    "Segment",
    "Fitting",
    "Flow",
    "Terminal",
    "Distribution",
    "Port",
    "Air",
    "Valve",
    "Damper",
    "Meter",
    "Cable",
    "Carrier",
    "Light",
    "Fixture",
    "Outlet",
    "Sanitary",
    "Energy",
    "Conversion",
    "Device",
    "Controller",
    "Unit",
    "Footing",
    "Pile",
    "Ramp",
    "Chimney",
    "Shading",
    "Virtual",
    "Grid",
    "Annotation",
    "Zone",
    "System",
    "Group",
    "Assembly",
    "Part",
    "Transport",
    "Reinforcing",
    "Bar",
    "Mesh",
    "Tendon",
    "Discrete",
    "Accessory",
    "Fastener",
    "Mechanical",
    "Geographic",
    "Civil",
    "Bearing",
    "Course",
    "Earthworks",
    "Fill",
    "Cut",
    "Kerb",
    "Pavement",
    "Sign",
    "Signal",
    "Facility",
    "Bridge",
    "Road",
    "Railway",
    "Marine",
    "Tunnel",
    "Alignment",
    "Spatial",
    "External",
    "Type",
    "Body",
    "Electric",
    "Appliance",
    "Communications",
    "Fire",
    "Suppression",
    "Protective",
    "Switching",
    "Tank",
    "Pump",
    "Fan",
    "Boiler",
    "Chiller",
    "Coil",
    "Heat",
    "Exchanger",
    "Humidifier",
    "Filter",
    "Interceptor",
    "Treatment",
    "Moving",
    "Instrument",
    "Sensor",
    "Actuator",
    "Alarm",
    "Audio",
    "Visual",
    "Junction",
    "Box",
    "Lamp",
    "Motor",
    "Connection",
    "Storage",
    "Cooling",
    "Tower",
    "Burner",
    "Evaporative",
    "Cooler",
    "Evaporator",
    "Condenser",
    "Compressor",
    "Generator",
    "Transformer",
    "Medical",
    "Equipment",
    "Solar",
    "Wind",
    "Turbine",
    "Engine",
    "Silencer",
    "Vibration",
    "Isolator",
    "Impact",
    "Protection",
    "Load",
];

/// `ifcClassName`: IFCWALLSTANDARDCASE → IfcWallStandardCase by the word list (longest word first, left to right, as
/// the TS regular expression matches), for classes IFClite's schema tables do not know.
pub fn ifc_class_name(upper: &str) -> String {
    if upper.is_empty() {
        return String::new();
    }
    if upper.chars().any(|c| c.is_lowercase()) {
        return upper.to_string();
    }
    let mut words: Vec<&str> = Vec::new();
    for w in WORDS {
        if !words.contains(w) {
            words.push(w);
        }
    }
    words.sort_by_key(|w| std::cmp::Reverse(w.len())); // stable: equal lengths keep the list's order
    let body = upper.strip_prefix("IFC").unwrap_or(upper).to_lowercase();
    let b = body.as_bytes();
    let mut pretty = String::with_capacity(body.len());
    let mut i = 0;
    while i < b.len() {
        let hit = words.iter().find(|w| b.len() - i >= w.len() && b[i..i + w.len()].eq_ignore_ascii_case(w.as_bytes()));
        match hit {
            Some(w) => {
                pretty.push_str(&body[i..i + 1].to_uppercase());
                pretty.push_str(&body[i + 1..i + w.len()].to_lowercase());
                i += w.len();
            }
            None => {
                let c = body[i..].chars().next().unwrap();
                pretty.push(c);
                i += c.len_utf8();
            }
        }
    }
    let mut chars = pretty.chars();
    match chars.next() {
        Some(first) => format!("Ifc{}{}", first.to_uppercase(), chars.as_str()),
        None => "Ifc".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_print_like_javascript() {
        for (v, s) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (0.1, "0.1"),
            (-2.5, "-2.5"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (123456789.125, "123456789.125"),
            (1.5e-7, "1.5e-7"),
            (0.000001, "0.000001"),
            (1e-7, "1e-7"),
            (0.1 + 0.2, "0.30000000000000004"),
            (2e-3 * 1000.0, "2"),
            (f64::MAX, "1.7976931348623157e+308"),
        ] {
            assert_eq!(number_to_string(v), s, "{v:e}");
        }
    }

    #[test]
    fn decodes_step_escapes_like_core() {
        assert_eq!(decode_ifc("S\\X2\\00E4\\X0\\ili\\X2\\00F6\\X0\\"), "Säiliö");
        assert_eq!(decode_ifc("\\X4\\0001F600\\X0\\"), "😀");
        assert_eq!(decode_ifc("a\\X\\E4b"), "aäb");
        assert_eq!(decode_ifc("\\S\\d"), "ä");
        assert_eq!(decode_ifc("a\\\\b"), "a\\b");
        assert_eq!(decode_ifc("plain"), "plain");
    }

    #[test]
    fn class_names_by_the_word_list() {
        assert_eq!(ifc_class_name("IFCWALLSTANDARDCASE"), "IfcWallStandardCase");
        assert_eq!(ifc_class_name("IFCAIRTERMINALBOX"), "IfcAirTerminalBox");
        assert_eq!(ifc_class_name("IFCXYZ"), "IfcXyz");
        assert_eq!(ifc_class_name("IfcWall"), "IfcWall");
    }
}
