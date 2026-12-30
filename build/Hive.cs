// Hive.exe: runs app\launch.js with Node, without showing a console window.
// The Node that came with Hive Setup.exe comes first (runtime\node.exe), then one that is installed on the PC.
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class Hive
{
    static string FindNode(string home)
    {
        string own = Path.Combine(home, "runtime\\node.exe");
        if (File.Exists(own)) return own;
        string paths = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in paths.Split(';'))
        {
            try
            {
                string exe = Path.Combine(dir.Trim().Trim('"'), "node.exe");
                if (dir.Trim().Length > 0 && File.Exists(exe)) return exe;
            }
            catch (ArgumentException) { }
        }
        foreach (string name in new string[] { "ProgramW6432", "ProgramFiles", "ProgramFiles(x86)" })
        {
            string root = Environment.GetEnvironmentVariable(name);
            if (!string.IsNullOrEmpty(root) && File.Exists(Path.Combine(root, "nodejs\\node.exe"))) return Path.Combine(root, "nodejs\\node.exe");
        }
        return null;
    }

    static int Stop(string message)
    {
        MessageBox.Show(message, "Hive", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return 1;
    }

    [STAThread]
    static int Main(string[] args)
    {
        string home = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string script = Path.Combine(home, "app\\launch.js");
        if (!File.Exists(script)) return Stop("Hive's files are missing.\n\nExpected: " + script);
        string node = FindNode(home);
        if (node == null) return Stop("Hive's own copy of Node is missing.\n\nOpen Hive Setup.exe again to put it back, or install Node.js from nodejs.org.");

        ProcessStartInfo info = new ProcessStartInfo(node, "\"" + script + "\"" + (Array.IndexOf(args, "--no-window") >= 0 ? " --no-window" : ""));
        info.WorkingDirectory = home;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardError = true;
        info.EnvironmentVariables["HIVE_HOME"] = home;
        try
        {
            using (Process p = Process.Start(info))
            {
                string error = p.StandardError.ReadToEnd();
                p.WaitForExit();
                if (p.ExitCode != 0) return Stop("Hive could not start.\n\n" + (error.Length > 600 ? error.Substring(0, 600) : error));
            }
        }
        catch (Exception e) { return Stop("Hive could not start.\n\n" + e.Message); }
        return 0;
    }
}
