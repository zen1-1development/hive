// Turns stroke descriptions into clean outlines with Windows' own geometry engine.
// In: one glyph per line,  name TAB op;op;...   Out: one glyph per line, name TAB contours.
//   s w closed x,y,r ...   a pen stroke of width w along a line whose corners are rounded by r
//   f x,y ...              a filled shape        c x,y ...  a cut-out        k y0 y1  keep only this band (for what came before)
// Horizontal parts come out thinner than vertical ones: the pen works in a stretched space.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Media;

static class Shape {
  const double Tol = 0.02;
  static double contrast = 0.82, soften = 15;
  static double N(string s) { return double.Parse(s, CultureInfo.InvariantCulture); }
  static string F(double v) { return v.ToString("0.##", CultureInfo.InvariantCulture); }

  static Geometry Poly(string[] pts) {
    var g = new StreamGeometry { FillRule = FillRule.Nonzero };
    using (var c = g.Open()) {
      for (int i = 0; i < pts.Length; i++) { var a = pts[i].Split(','); var p = new Point(N(a[0]), N(a[1])); if (i == 0) c.BeginFigure(p, true, true); else c.LineTo(p, true, false); }
    }
    return g;
  }
  static Geometry Stroke(double w, bool closed, string[] raw) {
    var p = new List<Point>(); var r = new List<double>();
    foreach (var s in raw) { var a = s.Split(','); p.Add(new Point(N(a[0]), N(a[1]) / contrast)); r.Add(a.Length > 2 ? N(a[2]) : 0); }
    int n = p.Count;
    var g = new StreamGeometry();
    using (var c = g.Open()) {
      bool begun = false;
      for (int i = 0; i < n; i++) {
        bool end = !closed && (i == 0 || i == n - 1);
        Point a, b; double t = 0;
        if (end || r[i] <= 0) { a = b = p[i]; }
        else {
          Vector u = p[(i + n - 1) % n] - p[i], v = p[(i + 1) % n] - p[i];
          double lu = u.Length, lv = v.Length; u.Normalize(); v.Normalize();
          double turn = Math.PI - Math.Acos(Math.Max(-1, Math.Min(1, u * v)));
          bool pu = !closed && i == 1, nv = !closed && i == n - 2;
          t = Math.Min(r[i] * Math.Tan(turn / 2), Math.Min(lu * (pu ? .98 : .5), lv * (nv ? .98 : .5)));
          a = p[i] + u * t; b = p[i] + v * t;
          double rad = t / Math.Tan(turn / 2);
          double cr = u.X * v.Y - u.Y * v.X;
          if (!begun) { c.BeginFigure(a, false, closed); begun = true; } else c.LineTo(a, true, true);
          c.ArcTo(b, new Size(rad, rad), 0, false, cr < 0 ? SweepDirection.Clockwise : SweepDirection.Counterclockwise, true, true);
          continue;
        }
        if (!begun) { c.BeginFigure(a, false, closed); begun = true; } else c.LineTo(a, true, false);
      }
    }
    var pen = new Pen(Brushes.Black, w) { StartLineCap = PenLineCap.Flat, EndLineCap = PenLineCap.Flat, LineJoin = PenLineJoin.Miter, MiterLimit = 12 };
    var o = g.GetWidenedPathGeometry(pen, Tol, ToleranceType.Absolute).GetOutlinedPathGeometry(Tol, ToleranceType.Absolute);
    return new PathGeometry(o.Figures, FillRule.Nonzero, new ScaleTransform(1, contrast));
  }
  static Geometry Join(Geometry a, Geometry b, GeometryCombineMode m) { return a == null ? b : Geometry.Combine(a, b, m, null, Tol, ToleranceType.Absolute); }

  // Rounds every outer corner a little, like the letters in the logo.
  static Geometry Soft(Geometry g, double r) {
    if (r <= 0) return g;
    // First fill hairline gaps where a bowl meets its stem.
    double q = 8;
    var fat = Geometry.Combine(g, g.GetWidenedPathGeometry(new Pen(Brushes.Black, q * 2) { LineJoin = PenLineJoin.Miter, MiterLimit = 12 }, Tol, ToleranceType.Absolute), GeometryCombineMode.Union, null, Tol, ToleranceType.Absolute);
    g = Geometry.Combine(fat, fat.GetWidenedPathGeometry(new Pen(Brushes.Black, q * 2) { LineJoin = PenLineJoin.Round }, Tol, ToleranceType.Absolute), GeometryCombineMode.Exclude, null, Tol, ToleranceType.Absolute);
    var pen = new Pen(Brushes.Black, r * 2) { LineJoin = PenLineJoin.Miter, MiterLimit = 12 };
    var less = Geometry.Combine(g, g.GetWidenedPathGeometry(pen, Tol, ToleranceType.Absolute), GeometryCombineMode.Exclude, null, Tol, ToleranceType.Absolute);
    var round = new Pen(Brushes.Black, r * 2) { LineJoin = PenLineJoin.Round };
    return Geometry.Combine(less, less.GetWidenedPathGeometry(round, Tol, ToleranceType.Absolute), GeometryCombineMode.Union, null, Tol, ToleranceType.Absolute);
  }
  static void Main(string[] args) {
    contrast = N(args[2]); soften = N(args[3]);
    var o = new StringBuilder();
    foreach (var line in File.ReadAllLines(args[0])) {
      var cut = line.IndexOf('\t'); if (cut < 0) continue;
      Geometry all = null, part = null; double soft = soften;
      foreach (var op in line.Substring(cut + 1).Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries)) {
        var t = op.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        if (t[0] == "s") part = Join(part, Stroke(N(t[1]), t[2] == "1", t.Skip(3).ToArray()), GeometryCombineMode.Union);
        else if (t[0] == "f") part = Join(part, Poly(t.Skip(1).ToArray()), GeometryCombineMode.Union);
        else if (t[0] == "c") part = Join(part, Poly(t.Skip(1).ToArray()), GeometryCombineMode.Exclude);
        else if (t[0] == "k") { if (part == null) continue; part = Join(part, new RectangleGeometry(new Rect(-3000, N(t[1]), 9000, N(t[2]) - N(t[1]))), GeometryCombineMode.Intersect); all = Join(all, part, GeometryCombineMode.Union); part = null; }
        else if (t[0] == "r") soft = N(t[1]);
      }
      if (part != null) all = Join(all, part, GeometryCombineMode.Union);
      o.Append(line.Substring(0, cut)).Append('\t');
      if (all != null) {
        var g = Soft(all, soft).GetOutlinedPathGeometry(Tol, ToleranceType.Absolute);
        foreach (var fig in g.Figures) {
          o.Append("M ").Append(F(fig.StartPoint.X)).Append(' ').Append(F(fig.StartPoint.Y)).Append(' ');
          foreach (var sg in fig.Segments) {
            IEnumerable<Point> ps; string k;
            if (sg is LineSegment) { k = "L"; ps = new[] { ((LineSegment)sg).Point }; }
            else if (sg is PolyLineSegment) { k = "L"; ps = ((PolyLineSegment)sg).Points; }
            else if (sg is BezierSegment) { var b = (BezierSegment)sg; k = "C"; ps = new[] { b.Point1, b.Point2, b.Point3 }; }
            else if (sg is PolyBezierSegment) { k = "C"; ps = ((PolyBezierSegment)sg).Points; }
            else throw new Exception("segment " + sg.GetType().Name);
            var a = ps.ToArray(); int step = k == "L" ? 1 : 3;
            for (int i = 0; i < a.Length; i += step) { o.Append(k).Append(' '); for (int j = 0; j < step; j++) o.Append(F(a[i + j].X)).Append(' ').Append(F(a[i + j].Y)).Append(' '); }
          }
          o.Append("Z ");
        }
      }
      o.Append('\n');
    }
    File.WriteAllText(args[1], o.ToString());
  }
}
