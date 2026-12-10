// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The program on the command line, for agents, scripts and CI: `open-model-viewer quantities talo.ifc --class walls`.
//! A command is the assistant's questions (tools.json) asked through the same pipe (link.rs): the model is opened in the
//! app, which runs without its window if it was not running, and its answer is printed as it gives it. Nothing is
//! counted here. The data goes to stdout, what it is and how it went to stderr.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{Map, Value, json};

use crate::{Answer, link};

/// What the program can be asked on the command line.
pub const COMMANDS: [&str; 4] = ["overview", "quantities", "properties", "export"];

/// The exit codes.
pub mod exit {
    /// Done.
    pub const OK: i32 = 0;
    /// The app could not do it; what it said is printed.
    pub const REFUSED: i32 = 1;
    /// Wrong arguments, or a model file that is not there.
    pub const USAGE: i32 = 2;
    /// The app did not start or did not answer.
    pub const NO_APP: i32 = 3;
}

// What the app says while it opens a model (apps/desktop/src-tauri/src/mcp.rs and model_overview in
// apps/web/src/actions.ts), and when it asks the user whether to open a large one.
const STILL_OPENING: &str = "The model is still opening";
const OPENING: &str = "A model is still opening.";
const ASKING: &str = "The app is asking the user";

/// How often to ask whether a large model is open yet.
const WAIT: Duration = Duration::from_secs(1);

/// Whether the arguments (without the program's own name) are a command rather than files to open in the window.
pub fn is_command(args: &[String]) -> bool {
    args.first()
        .is_some_and(|a| COMMANDS.contains(&a.as_str()) || HELP.contains(&a.as_str()) || VERSION.contains(&a.as_str()))
}

const HELP: [&str; 3] = ["help", "-h", "--help"];
const VERSION: [&str; 2] = ["-V", "--version"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    Overview,
    Quantities,
    Properties,
    Export,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    /// The app's answer.
    Text,
    /// The table's file.
    Csv,
    Xlsx,
}

/// A command as it is to be run.
#[derive(Debug, Clone, PartialEq)]
pub struct Cli {
    pub command: Command,
    pub models: Vec<PathBuf>,
    /// The tool's arguments.
    pub args: Map<String, Value>,
    pub format: Format,
    pub out: Option<PathBuf>,
    pub json: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Parsed {
    Help,
    Version,
    Run(Cli),
}

/// What the options are for.
#[derive(Clone, Copy, PartialEq)]
enum For {
    All,
    /// quantities, properties, export
    Elements,
    /// quantities, export
    Table,
    Properties,
}

const OPTIONS: [(&str, For); 11] = [
    ("--class", For::Elements),
    ("--storey", For::Elements),
    ("--id", For::Elements),
    ("--where", For::Elements),
    ("--group-by", For::Table),
    ("--column", For::Table),
    ("--table", For::Table),
    ("--search", For::Properties),
    ("--format", For::Table),
    ("--out", For::All),
    ("--json", For::All),
];

impl For {
    fn has(self, c: Command) -> bool {
        match self {
            For::All => true,
            For::Elements => c != Command::Overview,
            For::Table => matches!(c, Command::Quantities | Command::Export),
            For::Properties => c == Command::Properties,
        }
    }
}

/// One `--where`: a property (none: a text in the type, system or name) and its values or range.
#[derive(Default)]
struct Condition {
    property: Option<String>,
    values: Vec<String>,
    min: Option<f64>,
    max: Option<f64>,
}

fn condition(s: &str) -> Result<Condition, String> {
    let number = |n: &str, what: &str| {
        n.trim().replace(',', ".").parse::<f64>().map_err(|_| format!("--where {s}: {what} is a number"))
    };
    let named = |p: &str| Some(p.trim().to_string()).filter(|p| !p.is_empty());
    let mut c = Condition::default();
    if let Some((p, n)) = s.split_once(">=") {
        (c.property, c.min) = (named(p), Some(number(n, "the least")?));
    } else if let Some((p, n)) = s.split_once("<=") {
        (c.property, c.max) = (named(p), Some(number(n, "the most")?));
    } else if let Some((p, v)) = s.split_once('=') {
        (c.property, c.values) = (named(p), vec![v.trim().to_string()]);
    } else {
        c.values = vec![s.trim().to_string()];
    }
    if c.property.is_none() && (c.min.is_some() || c.max.is_some() || s.contains('=')) {
        return Err(format!("--where {s}: say which property, as in Area>=10 or FireRating=EI60"));
    }
    if c.values.iter().any(String::is_empty) {
        return Err(format!("--where {s}: give a value"));
    }
    Ok(c)
}

/// The conditions on one property are one: the app keeps the last of several (actions.ts, narrow).
fn conditions(all: Vec<Condition>) -> Value {
    let mut out: Vec<Condition> = Vec::new();
    for c in all {
        let key = |p: &Option<String>| p.as_deref().map(str::to_lowercase);
        match out.iter_mut().find(|o| key(&o.property) == key(&c.property)) {
            Some(o) => {
                o.values.extend(c.values);
                o.min = c.min.or(o.min);
                o.max = c.max.or(o.max);
            }
            None => out.push(c),
        }
    }
    out.into_iter()
        .map(|c| {
            let mut w = Map::new();
            if let Some(p) = c.property {
                w.insert("property".into(), p.into());
            }
            if !c.values.is_empty() {
                w.insert("values".into(), c.values.into());
            }
            for (k, v) in [("min", c.min), ("max", c.max)] {
                if let Some(v) = v {
                    w.insert(k.into(), v.into());
                }
            }
            Value::Object(w)
        })
        .collect()
}

/// The arguments, without the program's own name.
pub fn parse(args: &[String]) -> Result<Parsed, String> {
    let Some((first, rest)) = args.split_first() else { return Ok(Parsed::Help) };
    let command = match first.as_str() {
        a if HELP.contains(&a) => return Ok(Parsed::Help),
        a if VERSION.contains(&a) => return Ok(Parsed::Version),
        "overview" => Command::Overview,
        "quantities" => Command::Quantities,
        "properties" => Command::Properties,
        "export" => Command::Export,
        other => return Err(format!("there is no command \"{other}\"")),
    };
    let mut models = Vec::new();
    let mut given: Vec<(&str, String)> = Vec::new();
    let mut only_files = false;
    let mut it = rest.iter();
    while let Some(a) = it.next() {
        if only_files || a == "-" || !a.starts_with('-') {
            models.push(PathBuf::from(a));
            continue;
        }
        match a.as_str() {
            "--" => only_files = true,
            a if HELP.contains(&a) => return Ok(Parsed::Help),
            "--json" => given.push(("--json", String::new())),
            _ => {
                let (name, inline) = match a.split_once('=') {
                    Some((n, v)) => (n, Some(v.to_string())),
                    None => (a.as_str(), None),
                };
                let name = if name == "-o" { "--out" } else { name };
                let Some(&(name, _)) = OPTIONS.iter().find(|(o, _)| *o == name && *o != "--json") else {
                    return Err(format!("there is no option {name}"));
                };
                let value = match inline {
                    Some(v) => v,
                    // a value may start with "-": the storey -1
                    None => match it.next() {
                        Some(v) if !v.starts_with("--") => v.clone(),
                        _ => return Err(format!("{name} needs a value")),
                    },
                };
                given.push((name, value));
            }
        }
    }
    for (name, _) in &given {
        let (_, f) = OPTIONS.iter().find(|(o, _)| o == name).expect("an option");
        if !f.has(command) {
            return Err(format!("{name} is not for {first}"));
        }
    }
    if models.is_empty() {
        return Err(format!("give the model file: open-model-viewer {first} talo.ifc"));
    }
    let all = |name: &str| given.iter().filter(|(n, _)| *n == name).map(|(_, v)| v.clone()).collect::<Vec<_>>();
    let one = |name: &str| -> Result<Option<String>, String> {
        match &all(name)[..] {
            [] => Ok(None),
            [v] => Ok(Some(v.clone())),
            _ => Err(format!("{name} is given more than once")),
        }
    };

    let out = one("--out")?.map(PathBuf::from);
    let ext = out.as_ref().and_then(|o| o.extension()).and_then(|e| e.to_str()).map(str::to_lowercase);
    let format = match (one("--format")?.as_deref(), ext.as_deref(), command) {
        (Some("text"), ..) if command == Command::Export => {
            return Err("export makes a file: --format xlsx or csv".into());
        }
        (Some("text"), ..) => Format::Text,
        (Some("csv"), ..) => Format::Csv,
        (Some("xlsx"), ..) => Format::Xlsx,
        (Some(f), ..) => return Err(format!("--format is text, csv or xlsx, not {f}")),
        (None, Some("csv"), Command::Quantities | Command::Export) => Format::Csv,
        (None, Some("xlsx"), Command::Quantities | Command::Export) => Format::Xlsx,
        (None, _, Command::Export) => Format::Xlsx,
        (None, ..) => Format::Text,
    };
    if format == Format::Xlsx && out.is_none() && command == Command::Quantities {
        return Err("an Excel file is not for the screen: give --out table.xlsx".into());
    }

    let mut args = Map::new();
    let mut put = |k: &str, v: Vec<String>| {
        if !v.is_empty() {
            args.insert(k.into(), v.into());
        }
    };
    put("classes", all("--class"));
    put("storeys", all("--storey"));
    put("group_by", all("--group-by"));
    put("columns", all("--column"));
    put("search", all("--search"));
    let mut wheres = all("--where").iter().map(|w| condition(w)).collect::<Result<Vec<_>, _>>()?;
    let ids = all("--id");
    if !ids.is_empty() {
        wheres.push(Condition { property: Some("GlobalId".into()), values: ids, ..Condition::default() });
    }
    if !wheres.is_empty() {
        args.insert("where".into(), conditions(wheres));
    }
    if let Some(t) = one("--table")? {
        if t != "elements" && t != "rooms" {
            return Err(format!("--table is elements or rooms, not {t}"));
        }
        args.insert("table".into(), t.into());
    }
    // the whole model, whatever the app shows on its screen
    if command != Command::Overview {
        args.insert("scope".into(), "all".into());
    }
    let json = !all("--json").is_empty();
    Ok(Parsed::Run(Cli { command, models, args, format, out, json }))
}

/// Why a command was not done, and its exit code.
#[derive(Debug, PartialEq)]
pub struct Failed {
    pub code: i32,
    pub message: String,
}

fn failed(code: i32, message: impl Into<String>) -> Failed {
    Failed { code, message: message.into() }
}

/// What a command gives: the app's answer, a table's text, the file it went to.
#[derive(Debug, Default, PartialEq)]
pub struct Done {
    pub text: String,
    pub data: Option<String>,
    pub file: Option<PathBuf>,
}

/// Asks the app. `wait`: how often to ask whether a large model is open yet.
pub fn run(
    cli: &Cli,
    ask: &mut dyn FnMut(&str, &Map<String, Value>) -> Answer,
    wait: Duration,
    status: &mut dyn Write,
) -> Result<Done, Failed> {
    let mut asked = |tool: &str, args: &Map<String, Value>| {
        let a = ask(tool, args);
        match (a.refused, a.text == link::NO_ANSWER) {
            (true, true) => Err(failed(exit::NO_APP, a.text)),
            (true, false) if !a.text.starts_with(STILL_OPENING) => Err(failed(exit::REFUSED, a.text)),
            _ => Ok(a),
        }
    };
    let mut overview = String::new();
    for (i, model) in cli.models.iter().enumerate() {
        let path = std::path::absolute(model).unwrap_or_else(|_| model.clone());
        if !path.is_file() {
            return Err(failed(exit::USAGE, format!("there is no file {}", model.display())));
        }
        let mut a = asked(
            "open_model",
            &Map::from_iter([("file".into(), json!(path.to_string_lossy())), ("add".into(), json!(i > 0))]),
        )?;
        let mut told = false;
        // a large model takes longer than one question may
        while a.refused || a.text.starts_with(OPENING) {
            if !told {
                let _ = writeln!(status, "The app is opening {}…", model.display());
                told = true;
            }
            std::thread::sleep(wait);
            a = asked("model_overview", &Map::new())?;
        }
        if a.text.starts_with(ASKING) {
            return Err(failed(exit::REFUSED, format!("{} The app's settings say when a model is large.", a.text)));
        }
        overview = a.text;
    }
    match (cli.command, cli.format) {
        (Command::Overview, _) => Ok(Done { text: overview, ..Done::default() }),
        (Command::Properties, _) => Ok(Done { text: asked("properties", &cli.args)?.text, ..Done::default() }),
        (Command::Quantities, Format::Text) => {
            Ok(Done { text: asked("quantities", &cli.args)?.text, ..Done::default() })
        }
        (command, _) => {
            // the table as the answer has it, then its file
            asked("quantities", &cli.args)?;
            let format = if cli.format == Format::Csv { "csv" } else { "xlsx" };
            let saved = asked("export_table", &Map::from_iter([("format".into(), json!(format))]))?.text;
            let Some(file) = saved.lines().find_map(|l| l.strip_prefix("Saved: ")).map(PathBuf::from) else {
                return Err(failed(exit::REFUSED, saved));
            };
            let says = |to: &Path| {
                let line =
                    |l: &str| if l.starts_with("Saved: ") { format!("Saved: {}", to.display()) } else { l.into() };
                saved.lines().map(line).collect::<Vec<_>>().join("\n")
            };
            match &cli.out {
                Some(out) => {
                    move_file(&file, out).map_err(|e| failed(exit::REFUSED, format!("{}: {e}", out.display())))?;
                    Ok(Done { text: says(out), file: Some(out.clone()), ..Done::default() })
                }
                None if command == Command::Export => Ok(Done { text: saved, file: Some(file), ..Done::default() }),
                // the table on the screen: the app saved it in Downloads, it is not left there
                None => {
                    let data = fs::read_to_string(&file).map_err(|e| failed(exit::REFUSED, e.to_string()))?;
                    let _ = fs::remove_file(&file);
                    let text = saved.lines().filter(|l| !l.starts_with("Saved: ")).collect::<Vec<_>>().join("\n");
                    let mut data = data.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(data);
                    // a text's last line ends as the others do
                    if !data.ends_with('\n') {
                        data.push('\n');
                    }
                    Ok(Done { text, data: Some(data), ..Done::default() })
                }
            }
        }
    }
}

/// Moves a file, also to another disk. One that is there is replaced: it was asked for by its name.
fn move_file(from: &Path, to: &Path) -> io::Result<()> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    fs::copy(from, to)?;
    fs::remove_file(from)
}

/// Runs the command of `args` (without the program's own name) and prints what it gives; the exit code.
pub fn main(
    args: &[String],
    version: &str,
    ask: &mut dyn FnMut(&str, &Map<String, Value>) -> Answer,
    stdout: &mut dyn Write,
    stderr: &mut dyn Write,
) -> i32 {
    let json = args.iter().any(|a| a == "--json");
    let report = |out: &mut dyn Write, err: &mut dyn Write, f: Failed| {
        let _ = if json {
            writeln!(out, "{}", json!({ "ok": false, "exit": f.code, "error": f.message }))
        } else {
            writeln!(err, "open-model-viewer: {}", f.message)
        };
        f.code
    };
    let cli = match parse(args) {
        Ok(Parsed::Run(cli)) => cli,
        Ok(Parsed::Help) => {
            let _ = write!(stdout, "{}", help(version));
            return exit::OK;
        }
        Ok(Parsed::Version) => {
            let _ = writeln!(stdout, "open-model-viewer {version}");
            return exit::OK;
        }
        Err(e) => {
            if !json {
                let _ = writeln!(stderr, "open-model-viewer: {e}\nopen-model-viewer --help lists the commands.");
                return exit::USAGE;
            }
            return report(stdout, stderr, failed(exit::USAGE, e));
        }
    };
    let done = match run(&cli, ask, WAIT, stderr) {
        Ok(d) => d,
        Err(f) => return report(stdout, stderr, f),
    };
    let written = if cli.json {
        // a path that is not UTF-8 would not be JSON
        let text = |p: &Path| p.to_string_lossy().into_owned();
        let models: Vec<_> =
            cli.models.iter().map(|m| text(&std::path::absolute(m).unwrap_or_else(|_| m.clone()))).collect();
        let mut o = json!({ "ok": true, "command": args[0], "models": models, "text": done.text });
        if let Some(f) = &done.file {
            o["file"] = json!(text(f));
        }
        if let Some(d) = &done.data {
            o["csv"] = json!(d);
        }
        writeln!(stdout, "{o}")
    } else if let Some(data) = &done.data {
        writeln!(stderr, "{}", done.text).and_then(|()| write!(stdout, "{data}"))
    } else if let (Some(out), None) = (&cli.out, &done.file) {
        // the answer itself to the file
        if let Err(e) = fs::write(out, format!("{}\n", done.text)) {
            return report(stdout, stderr, failed(exit::REFUSED, format!("{}: {e}", out.display())));
        }
        writeln!(stderr, "Saved: {}", out.display())
    } else {
        writeln!(stdout, "{}", done.text)
    };
    // a reader that went away, as `| head` does
    let _ = written.and_then(|()| stdout.flush());
    exit::OK
}

pub fn help(version: &str) -> String {
    format!(
        r#"Open Model Viewer {version} on the command line: the desktop app's own tables of an IFC model.

Usage: open-model-viewer <command> <model.ifc>... [options]

Commands:
  overview     What is in the model: storeys, kinds of element with counts, the table's columns
  quantities   Counts, lengths, areas and volumes: the app's quantities table
  properties   The elements' properties and their values
  export       The quantities table as an Excel or CSV file

Which elements (quantities, properties, export), each as many times as needed:
  --class <kind>        A kind of element: walls, ovet, IfcDuctSegment
  --storey <storey>     A storey by name or number: "2. kerros", 2
  --id <GlobalId>       The element with this GlobalId
  --where <condition>   Property=value, Property>=number, Property<=number, or a text in the type, system or name
Quantities and export:
  --group-by <column>   Group by a column or property, outermost first: type, storey, FireRating
  --column <property>   A property as an extra column
  --table <table>       elements (the default) or rooms
Properties:
  --search <word>       Only properties whose name or value has the word: fire, palo
Output:
  --format <format>     quantities: text (the default), csv or xlsx; export: xlsx (the default) or csv
  -o, --out <file>      To this file, replacing it, instead of stdout (export: instead of Downloads)
  --json                One line of JSON on stdout: ok, text, and file or csv; or ok false, error and exit
  -h, --help            This help
  -V, --version         The version

The figures are the app's own table's, the same as in the app and through Claude. The app opens the model,
without its window if it is not running. If it is open, the model opens in it in place of the open ones.

Exit codes: 0 done, 1 the app could not do it (it says why), 2 wrong arguments or no such file, 3 the app did
not answer.

Examples:
  open-model-viewer overview talo.ifc
  open-model-viewer quantities talo.ifc --class walls --group-by storey --group-by type
  open-model-viewer quantities talo.ifc --format csv > table.csv
  open-model-viewer properties talo.ifc --id 2O2Fr$t4X7Zf8NOew3FLOH --search fire
  open-model-viewer export talo.ifc --table rooms --out rooms.xlsx
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split(' ').map(String::from).collect()
    }

    fn cli(line: &str) -> Cli {
        match parse(&args(line)) {
            Ok(Parsed::Run(c)) => c,
            other => panic!("{line}: {other:?}"),
        }
    }

    fn error(line: &str) -> String {
        parse(&args(line)).unwrap_err()
    }

    #[test]
    fn knows_a_command_from_files_to_open() {
        for a in ["overview", "quantities", "properties", "export", "--help", "-h", "help", "--version", "-V"] {
            assert!(is_command(&args(a)), "{a}");
        }
        for a in ["talo.ifc", "/home/me/quantities", "--background", "--mcp"] {
            assert!(!is_command(&args(a)), "{a}");
        }
        assert!(!is_command(&[]));
        assert_eq!(parse(&[]), Ok(Parsed::Help));
        assert_eq!(parse(&args("quantities talo.ifc --help")), Ok(Parsed::Help));
        assert_eq!(parse(&args("--version")), Ok(Parsed::Version));
    }

    #[test]
    fn turns_options_into_the_tools_arguments() {
        let c = cli("quantities a.ifc b.ifc --class walls --class=ovet --storey -1 --group-by storey --group-by type \
                     --column FireRating --table rooms --json");
        assert_eq!(c.command, Command::Quantities);
        assert_eq!(c.models, [PathBuf::from("a.ifc"), PathBuf::from("b.ifc")]);
        assert_eq!(
            Value::Object(c.args),
            json!({
                "classes": ["walls", "ovet"],
                "storeys": ["-1"],
                "group_by": ["storey", "type"],
                "columns": ["FireRating"],
                "table": "rooms",
                "scope": "all",
            })
        );
        assert!(c.json);
        assert_eq!((c.format, c.out), (Format::Text, None));
        assert_eq!(Value::Object(cli("overview a.ifc").args), json!({}), "what the app shows");
    }

    #[test]
    fn conditions_on_one_property_are_one() {
        let c = cli("properties a.ifc --where FireRating=EI60 --where firerating=EI30 --where Area>=2,5 \
                     --where Area<=10 --where cold --id 2O2Fr$t4X7Zf8NOew3FLOH --search palo --search fire");
        assert_eq!(
            Value::Object(c.args),
            json!({
                "search": ["palo", "fire"],
                "where": [
                    { "property": "FireRating", "values": ["EI60", "EI30"] },
                    { "property": "Area", "min": 2.5, "max": 10.0 },
                    { "values": ["cold"] },
                    { "property": "GlobalId", "values": ["2O2Fr$t4X7Zf8NOew3FLOH"] },
                ],
                "scope": "all",
            })
        );
    }

    #[test]
    fn the_format_follows_the_file() {
        let f = |line: &str| {
            let c = cli(line);
            (c.format, c.out)
        };
        assert_eq!(f("export a.ifc"), (Format::Xlsx, None));
        assert_eq!(f("export a.ifc --format csv"), (Format::Csv, None));
        assert_eq!(f("export a.ifc -o x.CSV"), (Format::Csv, Some("x.CSV".into())));
        assert_eq!(f("quantities a.ifc --format csv"), (Format::Csv, None));
        assert_eq!(f("quantities a.ifc --out x.xlsx"), (Format::Xlsx, Some("x.xlsx".into())));
        assert_eq!(f("quantities a.ifc --out x.txt"), (Format::Text, Some("x.txt".into())));
        assert_eq!(f("overview a.ifc --out x.csv"), (Format::Text, Some("x.csv".into())));
        assert_eq!(f("quantities -- --odd.ifc").1, None);
        assert_eq!(cli("quantities -- --odd.ifc").models, [PathBuf::from("--odd.ifc")]);
    }

    #[test]
    fn says_what_is_wrong() {
        assert_eq!(error("count a.ifc"), "there is no command \"count\"");
        assert_eq!(error("quantities"), "give the model file: open-model-viewer quantities talo.ifc");
        assert_eq!(error("quantities a.ifc --colour red"), "there is no option --colour");
        assert_eq!(error("quantities a.ifc --class"), "--class needs a value");
        assert_eq!(error("quantities a.ifc --class --json"), "--class needs a value");
        assert_eq!(error("overview a.ifc --class walls"), "--class is not for overview");
        assert_eq!(error("properties a.ifc --group-by type"), "--group-by is not for properties");
        assert_eq!(error("quantities a.ifc --search fire"), "--search is not for quantities");
        assert_eq!(error("quantities a.ifc --format pdf"), "--format is text, csv or xlsx, not pdf");
        assert_eq!(error("export a.ifc --format text"), "export makes a file: --format xlsx or csv");
        assert_eq!(
            error("quantities a.ifc --format xlsx"),
            "an Excel file is not for the screen: give --out table.xlsx"
        );
        assert_eq!(error("quantities a.ifc --table walls"), "--table is elements or rooms, not walls");
        assert_eq!(error("quantities a.ifc -o x --out y"), "--out is given more than once");
        assert!(error("quantities a.ifc --where Area>=big").contains("the least is a number"));
        assert!(error("quantities a.ifc --where >=2").contains("say which property"));
        assert!(error("quantities a.ifc --where Name=").contains("give a value"));
    }

    /// An app that answers as the real one does, with a large model that takes a while.
    fn app(dir: &Path) -> impl FnMut(&str, &Map<String, Value>) -> Answer {
        let dir = dir.to_path_buf();
        let mut opening = 2;
        let mut n = 0;
        move |tool, args| match tool {
            "open_model" if args["file"].as_str().unwrap().ends_with("large.ifc") => {
                Answer::refused("The model is still opening: a large one takes a while.")
            }
            "open_model" => Answer::new("Open: a.ifc; 3 elements"),
            "model_overview" if opening > 0 => {
                opening -= 1;
                Answer::new("A model is still opening.\nOpen: a.ifc")
            }
            "model_overview" => Answer::new("Open: large.ifc; 9 elements"),
            "quantities" | "properties" if args.contains_key("classes") => {
                Answer::refused("No kind of element \"x\" in the model.")
            }
            "quantities" => Answer::new("Whole model: 3 elements\n | Count\nTotal | 3"),
            "export_table" => {
                n += 1;
                let file = dir.join(format!("a_elements ({n}).{}", args["format"].as_str().unwrap()));
                fs::write(&file, "\u{feff}Type;Count\nWall;3").unwrap();
                Answer::new(format!("Whole model: 3 elements\nSaved: {}\nNo element lacks a figure.", file.display()))
            }
            other => Answer::new(format!("{other} {}", Value::Object(args.clone()))),
        }
    }

    fn main_of(line: &str, dir: &Path) -> (i32, String, String) {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let mut ask = app(dir);
        let code = main(&args(line), "9.9.9", &mut ask, &mut out, &mut err);
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }

    #[test]
    fn runs_the_commands() {
        let dir = tempfile::tempdir().unwrap();
        let downloads = tempfile::tempdir().unwrap();
        let model = |n: &str| {
            let p = dir.path().join(n);
            fs::write(&p, "ISO-10303-21;").unwrap();
            p.display().to_string()
        };
        let (a, large) = (model("a.ifc"), model("large.ifc"));
        let run = |line: String| main_of(&line, downloads.path());

        assert_eq!(run(format!("overview {a}")), (0, "Open: a.ifc; 3 elements\n".into(), String::new()));
        let (code, out, err) = run(format!("overview {large}"));
        assert_eq!((code, out.as_str()), (0, "Open: large.ifc; 9 elements\n"), "waited for it");
        assert!(err.starts_with("The app is opening"));

        let (code, out, _) = run(format!("quantities {a} --format csv"));
        assert_eq!((code, out.as_str()), (0, "Type;Count\nWall;3\n"), "the table's file");
        assert_eq!(fs::read_dir(downloads.path()).unwrap().count(), 0, "not left in Downloads");

        let to = dir.path().join("t.xlsx");
        let (code, out, _) = run(format!("export {a} --out {} --json", to.display()));
        let o: Value = serde_json::from_str(&out).unwrap();
        assert_eq!((code, &o["ok"], &o["file"]), (0, &json!(true), &json!(to)));
        assert!(o["text"].as_str().unwrap().contains(&format!("Saved: {}", to.display())));
        assert!(to.is_file());

        let (code, out, _) = run(format!("properties {a} --class x --json"));
        assert_eq!(code, exit::REFUSED);
        assert_eq!(serde_json::from_str::<Value>(&out).unwrap()["exit"], 1);
        let (code, _, err) = run(format!("quantities {a} --class x"));
        assert_eq!((code, err.as_str()), (1, "open-model-viewer: No kind of element \"x\" in the model.\n"));

        let (code, _, err) = run(format!("quantities {}", dir.path().join("none.ifc").display()));
        assert_eq!(code, exit::USAGE);
        assert!(err.contains("there is no file"));
        assert_eq!(run("quantities a.ifc --nope".into()).0, exit::USAGE);
        assert_eq!(run("--version".into()).1, "open-model-viewer 9.9.9\n");
        assert!(run("--help".into()).1.contains("Exit codes"));
    }

    #[test]
    fn says_when_the_app_does_not_answer() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.ifc");
        fs::write(&a, "").unwrap();
        let mut ask = |_: &str, _: &Map<String, Value>| Answer::refused(link::NO_ANSWER);
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = main(&[String::from("overview"), a.display().to_string()], "1", &mut ask, &mut out, &mut err);
        assert_eq!(code, exit::NO_APP);
    }
}
