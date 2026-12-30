// Hive Setup.exe: puts Hive on a PC that has nothing installed, updates an older Hive, and can take it away again.
// Everything it needs is inside it (payload.zip). It never needs admin rights and never touches memory or data when updating.
//
//   Hive Setup.exe                          install or update, then open Hive
//   Hive Setup.exe --uninstall              remove Hive, keep memory, chats and settings
//   --target "folder"  --quiet  --no-shortcuts  --no-open  --delete-memory  --log "file"
// All but --target, --uninstall and --delete-memory are for scripts, and those have to say which folder they mean.
// Exit codes: 0 done, 1 it did not work, 2 Setup is already open, 3 the options are wrong and nothing was touched.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

class Problem : Exception { public Problem(string message) : base(message) { } }

static class Setup
{
    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Hive";
    static string target, log;
    static bool quiet, shortcuts = true, open = true, uninstall, deleteMemory;
    public static Action<double, string> Tell = delegate { };

    static string Self { get { return Assembly.GetExecutingAssembly().Location; } }
    static string Under(string name) { return Path.Combine(target, name); }
    static string Version { get { Version v = Assembly.GetExecutingAssembly().GetName().Version; return v.Major + "." + v.Minor + "." + v.Build; } }

    static readonly string[] ForScripts = { "--quiet", "--no-shortcuts", "--no-open", "--log" };
    static bool IsScript(string[] args) { return !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("HIVE_DRY")) || Array.Exists(args, delegate(string a) { return Array.IndexOf(ForScripts, a.ToLowerInvariant()) >= 0; }); }

    // Reads the options and touches nothing. Returns what is wrong with them, or null.
    // The usual folder is only for someone who opens Setup by hand: a slip in a script must never end up there.
    static string Options(string[] args)
    {
        target = log = null; quiet = uninstall = deleteMemory = false; shortcuts = open = true;
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].ToLowerInvariant();
            if (a == "--target" || a == "--log")
            {
                string v = i + 1 < args.Length ? args[++i] : "";
                if (v.Trim() == "" || v.StartsWith("--", StringComparison.Ordinal)) return a + " has nothing after it.";
                if (!Regex.IsMatch(v, @"^([A-Za-z]:[\\/]|\\\\[^\\/]+\\[^\\/]+)[^:*?""<>|]*$")) return a + " needs a whole path, such as C:\\Games\\Hive. This is not one: " + v;
                if ((a == "--target" ? target : log) != null) return a + " is there twice.";
                if (a == "--target") target = v; else log = v;
            }
            else if (a == "--quiet") quiet = true;
            else if (a == "--no-shortcuts") shortcuts = false;
            else if (a == "--no-open") open = false;
            else if (a == "--uninstall") uninstall = true;
            else if (a == "--delete-memory") deleteMemory = true;
            else return "Hive Setup does not know this option: " + args[i];
        }
        if (deleteMemory && !uninstall) return "--delete-memory only goes with --uninstall.";
        if (target == null && IsScript(args)) return "Say which folder with --target. Scripts and tests never use the usual one.";
        return null;
    }

    [STAThread]
    static int Main(string[] args)
    {
        string wrong = Options(args);
        if (wrong != null)
        {
            wrong += " Nothing was changed.";
            Console.Error.WriteLine(wrong);
            if (!IsScript(args)) MessageBox.Show(wrong, "Hive", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 3;
        }
        Application.EnableVisualStyles();
        bool first;
        using (Mutex one = new Mutex(true, @"Local\HiveSetup", out first))
        {
            if (!first) { if (!quiet) MessageBox.Show("Hive Setup is already open.", "Hive"); return 2; }
            try
            {
                // The copy in Hive's own share folder always means the Hive it sits in.
                string at = Path.GetDirectoryName(Self) ?? "";
                bool inShare = Path.GetFileName(at).Equals("share", StringComparison.OrdinalIgnoreCase);
                if (target == null) target = uninstall && inShare ? Path.GetDirectoryName(at) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Hive");
                target = Path.GetFullPath(target).TrimEnd('\\');
                if (target.Length < 4) throw new Problem("Pick a folder for Hive, not a whole drive.");
                if (uninstall)
                {
                    if (!IsHive(target)) throw new Problem("Hive is not in " + target + ".");
                    // A program can't delete itself, so a copy in the temp folder does it.
                    if (Self.StartsWith(target + "\\", StringComparison.OrdinalIgnoreCase)) return FromTemp(one);
                }
            }
            catch (Exception e) { return Fail(e); }

            if (quiet) { try { if (uninstall) Remove(); else Install(); return 0; } catch (Exception e) { return Fail(e); } }
            if (uninstall)
            {
                bool? all = Window.AskRemove(target);
                if (all == null) return 1;
                deleteMemory = all.Value;
            }
            using (Window w = new Window(uninstall ? "Removing Hive" : IsHive(target) ? "Updating Hive" : "Installing Hive", uninstall ? (ThreadStart)Remove : Install, uninstall ? Kept() : null))
            {
                Application.Run(w);
                return w.Failed ? 1 : 0;
            }
        }
    }

    public static string Plain(Exception e)
    {
        if (e is Problem) return e.Message;
        if (e is UnauthorizedAccessException) return "Windows did not allow a change in " + target + ". Close Hive and any window that shows that folder, then try again.";
        if (e is IOException) return "A file could not be written. Close Hive, check that the disk has 200 MB free, then try again.\n\n" + e.Message;
        return e.Message;
    }
    public static int Fail(Exception e)
    {
        if (log != null) File.AppendAllText(log, "FAILED: " + (e is Problem ? e.Message : e.ToString()) + "\r\n");
        if (quiet) return 1;
        if (Application.OpenForms.Count == 0) MessageBox.Show(Plain(e), "Hive", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return 1;
    }
    static void Say(double part, string text) { if (log != null) File.AppendAllText(log, text + "\r\n"); Tell(part, text); }

    /* ---------- install and update ---------- */
    // Other apps have a folder called app too, so all three have to be right.
    static bool IsApp(string dir)
    {
        string about = Path.Combine(dir, "package.json");
        return File.Exists(Path.Combine(dir, "launch.js")) && File.Exists(Path.Combine(dir, "server.js")) && File.Exists(about) && Regex.IsMatch(File.ReadAllText(about), "\"name\"\\s*:\\s*\"hive\"");
    }
    // Files of Hive's app and something only Hive has in them.
    static readonly string[,] Pieces = { { "launch.js", "Started by Hive.exe" }, { "server.js", "Hive is running at" }, { "package.json", "\"name\": \"hive\"" }, { @"lib\agents.js", "<!-- hive:memory:start -->" }, { @"lib\store.js", "HIVE_HOME" }, { @"lib\memory.js", "<!-- hive:skill -->" } };
    // A Hive that lost some files, to a virus scanner or a removal that stopped halfway: its memory is there, and a piece of its app.
    static bool IsDamaged(string dir)
    {
        if (!File.Exists(Path.Combine(dir, @"memory\_topics.json"))) return false;
        for (int i = 0; i < Pieces.GetLength(0); i++)
        {
            string f = Path.Combine(dir, "app", Pieces[i, 0]);
            try { if (File.Exists(f) && File.ReadAllText(f).Contains(Pieces[i, 1])) return true; } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
        return false;
    }
    // A folder with Hive in it. An update that was cut off left the app in one of the other two.
    static bool IsHive(string dir) { return IsDamaged(dir) || IsApp(Path.Combine(dir, "app")) || IsApp(Path.Combine(dir, @"setup-old\app")) || IsApp(Path.Combine(dir, "app-old")); }
    // Folders Setup made for itself hold these and nothing else.
    static bool IsOurs(string dir) { return Directory.Exists(dir) && Array.TrueForAll(Directory.GetFileSystemEntries(dir), delegate(string e) { return Array.IndexOf(Parts, Path.GetFileName(e)) >= 0; }); }
    // An empty folder, or the memory of a Hive that was removed: nothing Hive would write over.
    static bool IsFree(string dir)
    {
        bool memory = File.Exists(Path.Combine(dir, @"memory\_topics.json"));
        foreach (string e in Directory.GetFileSystemEntries(dir))
        {
            string n = Path.GetFileName(e);
            if ((n == "setup-new" || n == "setup-old") && IsOurs(e)) continue;
            if (!memory || Array.IndexOf(Parts, n) >= 0) return false;
        }
        return true;
    }

    static void Install()
    {
        if (File.Exists(target)) throw new Problem(target + " is a file, so Hive can't go there.");
        if (Directory.Exists(target) && !IsHive(target) && !IsFree(target))
            throw new Problem(target + " already holds something that isn't Hive, so nothing was changed. Rename that folder, then open Hive Setup again.");
        bool made = !Directory.Exists(target), had = IsHive(target);
        string fresh = Under("setup-new"), old = Under("setup-old");
        foreach (string d in new string[] { fresh, old }) if (Exists(d) && !IsOurs(d)) throw new Problem(d + " holds files that aren't Hive's, so nothing was changed. Move them, then open Hive Setup again.");
        Directory.CreateDirectory(target);
        // An update that was cut off left the working app here. Put it back first.
        foreach (string n in Parts) if (Exists(Path.Combine(old, n)) && !Exists(Under(n))) Move(Path.Combine(old, n), Under(n));
        Drop(fresh); Drop(old);
        try
        {
            Say(0.03, "Unpacking");
            Unpack(fresh);
            Say(0.8, "Putting everything in place");
            bool was = StopEngine();
            Directory.CreateDirectory(old);
            List<string> done = new List<string>();
            try
            {
                foreach (string n in Parts)
                {
                    if (Exists(Under(n))) Move(Under(n), Path.Combine(old, n));
                    done.Add(n);
                    Move(Path.Combine(fresh, n), Under(n));
                }
            }
            catch
            {
                foreach (string n in done) { try { if (Exists(Path.Combine(old, n))) { Drop(Under(n)); Move(Path.Combine(old, n), Under(n)); } } catch { } }
                if (was) Try(delegate { Start("--no-window"); });
                throw;
            }
            Try(delegate { Drop(old); });
            Try(delegate { Drop(fresh); });
            Say(0.9, "Keeping a copy to share");
            CopySelf(Under(@"share\Hive Setup.exe"));
            if (shortcuts) { Say(0.96, "Adding the shortcuts"); Try(delegate { AddShortcuts(quiet && had); }); Try(Register); }
            Say(1, open ? "Opening Hive" : "Done");
            if (open) Start("");
            else if (was) Start("--no-window"); // an open Hive window finds the new engine by itself
        }
        catch
        {
            Try(delegate { Drop(fresh); });
            if (made) Try(delegate { Directory.Delete(target); }); // only when it is empty
            throw;
        }
    }
    static readonly string[] Parts = { "app", "runtime", "Hive.exe" };

    static void Unpack(string to)
    {
        Directory.CreateDirectory(to);
        string root = Path.GetFullPath(to) + "\\";
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (ZipArchive zip = new ZipArchive(s, ZipArchiveMode.Read))
        {
            long all = 1, now = 0;
            foreach (ZipArchiveEntry e in zip.Entries) all += e.Length;
            byte[] part = new byte[1 << 20];
            foreach (ZipArchiveEntry e in zip.Entries)
            {
                string file = Path.GetFullPath(Path.Combine(to, e.FullName));
                if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new Problem("This setup file is damaged. Get it again.");
                if (e.Name == "") { Directory.CreateDirectory(file); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                using (Stream from = e.Open())
                using (FileStream f = File.Create(file))
                {
                    int n;
                    while ((n = from.Read(part, 0, part.Length)) > 0) { f.Write(part, 0, n); now += n; Tell(0.03 + 0.75 * now / all, "Unpacking"); }
                }
            }
        }
    }

    // Stops this folder's engine. running.json can be old, and any program can answer on its port, so the engine has to show that it can read the key
    // of this folder (app\lib\door.js). One that does not know that answer, up to 2.1, has to be Node, started with this folder's app.
    static bool StopEngine()
    {
        bool was = false;
        try
        {
            string r = File.ReadAllText(Under(@"data\running.json"));
            int port = int.Parse(Regex.Match(r, "\"port\"\\s*:\\s*(\\d+)").Groups[1].Value), pid = int.Parse(Regex.Match(r, "\"pid\"\\s*:\\s*(\\d+)").Groups[1].Value);
            byte[] number = new byte[32];
            using (RandomNumberGenerator g = RandomNumberGenerator.Create()) g.GetBytes(number);
            string ask = Hex(number);
            HttpWebRequest q = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/ping?ask=" + ask);
            q.Proxy = null; q.Timeout = 2500;
            using (StreamReader s = new StreamReader(q.GetResponse().GetResponseStream()))
            {
                string a = s.ReadToEnd();
                if (Regex.IsMatch(a, "\"app\"\\s*:\\s*\"hive\"") && (Proves(a, ask, port, pid) || RunsHere(pid))) was = End(Process.GetProcessById(pid));
            }
        }
        catch { /* not running */ }
        // Anything else that still runs on Hive's own Node would keep the file locked.
        foreach (Process p in Process.GetProcessesByName("node"))
            try { if (p.MainModule.FileName.Equals(Under(@"runtime\node.exe"), StringComparison.OrdinalIgnoreCase)) was |= End(p); } catch { }
        return was;
    }
    static string Hex(byte[] b) { return BitConverter.ToString(b).Replace("-", "").ToLowerInvariant(); }
    static bool Proves(string answer, string ask, int port, int pid)
    {
        string file = Under(@"data\door.txt");
        string proof = Regex.Match(answer, "\"proof\"\\s*:\\s*\"([0-9a-f]{64})\"").Groups[1].Value, version = Regex.Match(answer, "\"version\"\\s*:\\s*\"([^\"]*)\"").Groups[1].Value;
        if (proof == "" || !File.Exists(file)) return false;
        string want;
        using (HMACSHA256 h = new HMACSHA256(Encoding.UTF8.GetBytes(File.ReadAllText(file).Trim()))) want = Hex(h.ComputeHash(Encoding.UTF8.GetBytes("engine:" + ask + ":" + port + ":" + pid + ":" + version)));
        int off = want.Length ^ proof.Length;
        for (int i = 0; i < want.Length && i < proof.Length; i++) off |= want[i] ^ proof[i];
        return off == 0;
    }
    static bool RunsHere(int pid)
    {
        using (ManagementObjectSearcher q = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE Name = 'node.exe' AND ProcessId = " + pid))
            foreach (ManagementBaseObject p in q.Get()) if (Convert.ToString(p["CommandLine"]).IndexOf(Under(@"app\server.js"), StringComparison.OrdinalIgnoreCase) >= 0) return true;
        return false;
    }
    static bool End(Process p) { try { p.Kill(); p.WaitForExit(5000); } catch { } return true; }

    static void Start(string args)
    {
        ProcessStartInfo i = new ProcessStartInfo(Under("Hive.exe"), args);
        i.WorkingDirectory = target;
        i.UseShellExecute = false;
        Process.Start(i);
    }

    // Copied byte by byte, so the "came from the internet" mark stays behind.
    static void CopySelf(string to)
    {
        if (to.Equals(Self, StringComparison.OrdinalIgnoreCase)) return;
        Directory.CreateDirectory(Path.GetDirectoryName(to));
        string half = to + ".part";
        using (FileStream a = File.OpenRead(Self)) using (FileStream b = File.Create(half)) a.CopyTo(b, 1 << 20);
        if (File.Exists(to)) File.Delete(to);
        File.Move(half, to);
    }

    /* ---------- files ---------- */
    static bool Exists(string p) { return File.Exists(p) || Directory.Exists(p); }
    static void Try(ThreadStart run) { try { run(); } catch (Exception e) { if (log != null) File.AppendAllText(log, "skipped: " + e.Message + "\r\n"); } }
    // A virus scanner or a closing process can hold a file for a moment.
    static void Again(ThreadStart run)
    {
        for (int i = 0; ; i++)
            try { run(); return; }
            catch (Exception e) { if (i >= 24 || !(e is IOException || e is UnauthorizedAccessException)) throw; Thread.Sleep(250); }
    }
    static void Move(string a, string b) { Again(delegate { if (Directory.Exists(a)) Directory.Move(a, b); else File.Move(a, b); }); }
    static void Drop(string p) { if (Exists(p)) Again(delegate { if (Directory.Exists(p)) Directory.Delete(p, true); else if (File.Exists(p)) File.Delete(p); }); }

    // Waits until no other program has this file open.
    static void Free(string file) { Again(delegate { if (File.Exists(file)) using (File.Open(file, FileMode.Open, FileAccess.Read, FileShare.None)) { } }); }
    // Removes these files, and their folder once it is empty. Whatever else is in there belongs to someone.
    static void DropFiles(string folder, params string[] names)
    {
        string dir = Under(folder);
        if (!Directory.Exists(dir)) return;
        foreach (string n in names) foreach (string f in Directory.GetFiles(dir, n)) Drop(f);
        if (Directory.GetFileSystemEntries(dir).Length == 0) Drop(dir);
    }

    /* ---------- shortcuts and the list of installed apps ---------- */
    static string[] Links { get { return new string[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Hive.lnk"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Hive.lnk") }; } }
    static object Call(object o, string name, BindingFlags how, params object[] args) { return o.GetType().InvokeMember(name, how, null, o, args); }
    static object Link(string file)
    {
        object shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        return Call(shell, "CreateShortcut", BindingFlags.InvokeMethod, file);
    }
    // When Hive updates itself, a shortcut that someone removed stays away.
    static void AddShortcuts(bool onlyThere)
    {
        foreach (string file in Links)
        {
            if (onlyThere && !File.Exists(file)) continue;
            object l = Link(file);
            Call(l, "TargetPath", BindingFlags.SetProperty, Under("Hive.exe"));
            Call(l, "WorkingDirectory", BindingFlags.SetProperty, target);
            Call(l, "IconLocation", BindingFlags.SetProperty, Under("Hive.exe") + ",0");
            Call(l, "Description", BindingFlags.SetProperty, "AI agent teams for Roblox");
            Call(l, "Save", BindingFlags.InvokeMethod);
        }
    }
    static void Register()
    {
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            string me = "\"" + Under(@"share\Hive Setup.exe") + "\" --uninstall --target \"" + target + "\"";
            k.SetValue("DisplayName", "Hive");
            k.SetValue("DisplayVersion", Version);
            k.SetValue("DisplayIcon", Under("Hive.exe"));
            k.SetValue("Publisher", "Hive");
            k.SetValue("InstallLocation", target);
            k.SetValue("UninstallString", me);
            k.SetValue("QuietUninstallString", me + " --quiet");
            k.SetValue("EstimatedSize", 150 * 1024, RegistryValueKind.DWord);
            k.SetValue("NoModify", 1, RegistryValueKind.DWord);
            k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }

    /* ---------- uninstall ---------- */
    static int FromTemp(Mutex one)
    {
        string copy = Path.Combine(Path.GetTempPath(), "Hive uninstall " + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
        CopySelf(copy);
        one.ReleaseMutex();
        one.Dispose();
        ProcessStartInfo i = new ProcessStartInfo(copy, "--uninstall --target \"" + target + "\"" + (quiet ? " --quiet" : "") + (shortcuts ? "" : " --no-shortcuts") + (deleteMemory ? " --delete-memory" : "") + (log == null ? "" : " --log \"" + log + "\""));
        i.UseShellExecute = false;
        i.WorkingDirectory = Path.GetTempPath();
        Process.Start(i);
        return 0;
    }
    static string Kept() { return deleteMemory ? "Hive is gone. The agents you made stay in Claude's folders." + (Directory.Exists(Under("games")) ? "\nAgents of single games are still in " + Under("games") : "") + (Directory.Exists(Under("backups")) ? "\nYour backups are still in " + Under("backups") : "") : "Hive is gone. Your memory, library, thumbnails, chats and settings are still in\n" + target; }

    // Hive's window is a browser with a folder of its own. Only the one that uses this folder is closed.
    static void CloseWindow()
    {
        string mark = "--user-data-dir=" + Under(@"data\window");
        Try(delegate
        {
            using (ManagementObjectSearcher s = new ManagementObjectSearcher("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'msedge.exe' OR Name = 'chrome.exe'"))
                foreach (ManagementObject o in s.Get())
                {
                    string line = Convert.ToString(o["CommandLine"]);
                    int at = line.IndexOf(mark, StringComparison.OrdinalIgnoreCase), end = at + mark.Length;
                    if (at < 0 || (end < line.Length && line[end] != '"' && line[end] != ' ')) continue;
                    try { using (Process p = Process.GetProcessById(Convert.ToInt32(o["ProcessId"]))) { p.Kill(); p.WaitForExit(3000); } } catch (Exception) { } // already gone with the first one
                }
        });
    }

    static void Remove()
    {
        Thread.Sleep(600); // the program that started this copy is still closing
        Say(0.1, "Closing Hive");
        StopEngine();
        Say(0.3, "Removing the app");
        // These three say that this folder is Hive. They go last, so a removal that was stopped can be done again.
        bool ours = IsApp(Under("app")) || IsDamaged(target);
        string[] three = { "launch.js", "server.js", "package.json" };
        if (ours) foreach (string e in Directory.GetFileSystemEntries(Under("app"))) if (Array.IndexOf(three, Path.GetFileName(e)) < 0) Drop(e);
        DropFiles("runtime", "node.exe", "LICENSE.txt");
        if (IsOurs(Under("setup-new"))) Drop(Under("setup-new"));
        // What only makes sense while Hive is here. The keys for your AIs go too, also those in a list that could not be read.
        DropFiles("data", "connections.json", "connections.json.hive-tmp", "connections-unreadable-*.json", "door.txt", "ticket.json", "running.json", "engine.log", "starting.lock");
        Drop(Under(@"data\plan-runs"));
        CloseWindow();
        Try(delegate { Drop(Under(@"data\window")); });
        DropFiles("data"); // only when nothing is left in it
        if (ours) foreach (string n in three) Free(Path.Combine(Under("app"), n));
        Drop(Under("Hive.exe"));
        foreach (string n in new string[] { "app-old", "app-new" }) if (IsApp(Under(n))) Drop(Under(n));
        if (IsOurs(Under("setup-old"))) Drop(Under("setup-old"));
        DropFiles("share", "Hive Setup.exe", "Hive Setup.exe.part");
        if (shortcuts)
        {
            foreach (string file in Links)
                Try(delegate { if (File.Exists(file) && Under("Hive.exe").Equals(Convert.ToString(Call(Link(file), "TargetPath", BindingFlags.GetProperty)), StringComparison.OrdinalIgnoreCase)) File.Delete(file); });
            Try(delegate
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(UninstallKey)) if (k == null || !target.Equals(Convert.ToString(k.GetValue("InstallLocation")), StringComparison.OrdinalIgnoreCase)) return;
                Registry.CurrentUser.DeleteSubKeyTree(UninstallKey);
            });
        }
        if (deleteMemory)
        {
            Say(0.7, "Removing the memory");
            foreach (string n in new string[] { "memory", "library", "thumbnails" }) Drop(Under(n)); // backups stay: they are the way back
            // A game made from a Studio place has a folder here. Agents in it stay, like all agents, so only empty folders go.
            if (Directory.Exists(Under("games"))) { foreach (string d in Directory.GetDirectories(Under("games"))) Try(delegate { Directory.Delete(d); }); Try(delegate { Directory.Delete(Under("games")); }); }
            Drop(Under("data"));
            Try(delegate
            {
                // The skill Hive made only points at this memory.
                string skill = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), @".claude\skills\hive-memory\SKILL.md");
                if (!File.Exists(skill)) return;
                string text = File.ReadAllText(skill);
                if (text.Contains("<!-- hive:skill -->") && text.Contains("`" + Under("memory") + "`")) { File.Delete(skill); Directory.Delete(Path.GetDirectoryName(skill)); }
            });
        }
        if (ours) { DropFiles("app", three); }
        Try(delegate { if (Directory.GetFileSystemEntries(target).Length == 0) Directory.Delete(target); });
        Say(1, "Done");
        if (Path.GetFileName(Self).StartsWith("Hive uninstall ", StringComparison.Ordinal))
        {
            ProcessStartInfo i = new ProcessStartInfo("cmd.exe", "/d /c for /l %i in (1,1,60) do @(if exist \"" + Self + "\" (ping -n 3 127.0.0.1 >nul & del /q \"" + Self + "\" 2>nul))");
            i.UseShellExecute = false; i.CreateNoWindow = true; i.WorkingDirectory = Path.GetTempPath();
            Process.Start(i);
        }
    }
}

/* ---------- the window ---------- */
class Window : Form
{
    static readonly Color Ground = Color.FromArgb(11, 10, 9), Ink = Color.FromArgb(251, 245, 234), Muted = Color.FromArgb(179, 168, 150), Track = Color.FromArgb(51, 44, 35), Honey = Color.FromArgb(255, 225, 13), Amber = Color.FromArgb(255, 149, 0);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr w, int what, ref int value, int size);

    readonly float k;
    readonly Image mark;
    readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer();
    string title, status = "", ending;
    double want, shown;
    public bool Failed;
    bool finished;

    int Px(double v) { return (int)Math.Round(v * k); }

    Window(string title)
    {
        this.title = title;
        using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) k = g.DpiX / 96f;
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("mark.png")) mark = Image.FromStream(s);
        Text = "Hive";
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        BackColor = Ground; ForeColor = Ink;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false; MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(Px(460), Px(176));
        Font = new Font("Segoe UI", 10f);
        DoubleBuffered = true;
    }
    public Window(string title, ThreadStart work, string ending) : this(title)
    {
        this.ending = ending;
        Setup.Tell = delegate(double part, string text) { want = part; status = text; };
        tick.Interval = 16;
        tick.Tick += delegate
        {
            shown += (want - shown) * 0.18;
            Invalidate();
            if (finished && shown > 0.995) { tick.Stop(); Done(); }
        };
        Shown += delegate
        {
            tick.Start();
            Thread t = new Thread(delegate()
            {
                try { work(); BeginInvoke((MethodInvoker)delegate { want = 1; finished = true; }); }
                catch (Exception e) { Setup.Fail(e); BeginInvoke((MethodInvoker)delegate { Broken(Setup.Plain(e)); }); }
            });
            t.SetApartmentState(ApartmentState.STA); // shortcuts need it
            t.Start();
        };
        FormClosing += delegate(object s, FormClosingEventArgs e) { if (!finished && !Failed && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; }; // stopping halfway helps nobody
    }

    void Done() { if (ending == null) Close(); else Note("Done", ending); }
    void Broken(string message) { Failed = true; tick.Stop(); Note("That did not work", message); }
    void Note(string head, string text)
    {
        title = head; status = ""; want = shown = -1;
        Label l = new Label();
        l.Text = text; l.ForeColor = Muted; l.Location = new Point(Px(112), Px(70)); l.MaximumSize = new Size(Px(320), 0); l.AutoSize = true;
        Controls.Add(l);
        Button b = Press("Close", true);
        b.Click += delegate { Close(); };
        int y = Math.Max(Px(120), l.Bottom + Px(18));
        b.Location = new Point(Px(460 - 28) - b.Width, y);
        ClientSize = new Size(ClientSize.Width, b.Bottom + Px(20));
        Controls.Add(b); AcceptButton = b; b.Focus();
        Invalidate();
    }
    Button Press(string text, bool main)
    {
        Button b = new Button();
        b.Text = text; b.Size = new Size(Px(main ? 104 : 92), Px(34)); b.FlatStyle = FlatStyle.Flat; b.Cursor = Cursors.Hand;
        b.Font = new Font("Segoe UI Semibold", 9.5f);
        b.BackColor = main ? Color.FromArgb(255, 190, 10) : Color.FromArgb(31, 27, 23); b.ForeColor = main ? Color.FromArgb(28, 17, 0) : Ink;
        b.FlatAppearance.BorderColor = main ? b.BackColor : Track;
        return b;
    }

    // null: leave it. true: take the memory as well.
    public static bool? AskRemove(string target)
    {
        using (Window w = new Window("Remove Hive?"))
        {
            w.shown = w.want = -1;
            Label l = new Label();
            l.Text = "Your memory, library, thumbnails, chats and settings stay in " + target + ". Saved AI keys are removed."; l.ForeColor = Muted; l.Location = new Point(w.Px(112), w.Px(66)); l.MaximumSize = new Size(w.Px(320), 0); l.AutoSize = true;
            CheckBox c = new CheckBox();
            c.Text = "Delete all of that too, except backups"; c.AutoSize = true; c.FlatStyle = FlatStyle.Flat;
            Button yes = w.Press("Remove", true), no = w.Press("Cancel", false);
            yes.DialogResult = DialogResult.OK; no.DialogResult = DialogResult.Cancel;
            w.Controls.Add(l); w.Controls.Add(c); w.Controls.Add(no); w.Controls.Add(yes);
            c.Location = new Point(w.Px(112), l.Bottom + w.Px(12));
            yes.Location = new Point(w.Px(460 - 28) - yes.Width, c.Bottom + w.Px(18));
            no.Location = new Point(yes.Left - no.Width - w.Px(8), yes.Top);
            w.ClientSize = new Size(w.ClientSize.Width, yes.Bottom + w.Px(20));
            w.CancelButton = no;
            w.ActiveControl = no;
            return w.ShowDialog() == DialogResult.OK ? c.Checked : (bool?)null;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int on = 1;
        try { DwmSetWindowAttribute(Handle, 20, ref on, 4); } catch { }
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        Graphics g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(mark, new Rectangle(Px(28), Px(34), Px(64), Px(64)));
        using (Font f = new Font("Segoe UI Semibold", 15f)) TextRenderer.DrawText(g, title, f, new Point(Px(106), Px(30)), Ink);
        if (shown < 0) return;
        TextRenderer.DrawText(g, status, Font, new Point(Px(109), Px(66)), Muted);
        Rectangle bar = new Rectangle(Px(28), Px(130), ClientSize.Width - Px(56), Px(6));
        Bar(g, bar, new SolidBrush(Track));
        bar.Width = Math.Max(bar.Height, (int)(bar.Width * Math.Min(1, shown)));
        Bar(g, bar, new LinearGradientBrush(new Rectangle(bar.X - 1, bar.Y, ClientSize.Width, bar.Height), Honey, Amber, 0f));
    }
    static void Bar(Graphics g, Rectangle r, Brush b)
    {
        using (b) using (GraphicsPath p = new GraphicsPath())
        {
            p.AddArc(r.X, r.Y, r.Height, r.Height, 90, 180);
            p.AddArc(r.Right - r.Height, r.Y, r.Height, r.Height, 270, 180);
            p.CloseFigure();
            g.FillPath(b, p);
        }
    }
}
