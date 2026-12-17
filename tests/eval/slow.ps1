# Windows only: gives one process a small part of one processor core, to imitate a cheap phone.
# The slow-down in the browser's own tools does not reach web workers, and the bill reader is one.
param([int]$ProcessId, [double]$Times = 6)
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Slow {
  [StructLayout(LayoutKind.Sequential)] struct Rate { public uint Flags; public uint Cpu; }
  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr j, int c, ref Rate r, int len);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  public static void Cap(int pid, uint cpu) {
    var j = CreateJobObject(IntPtr.Zero, null);
    var r = new Rate { Flags = 1 | 4, Cpu = cpu }; // on, hard cap; in 1/100 % of all cores together
    if (!SetInformationJobObject(j, 15, ref r, Marshal.SizeOf(r))) throw new Exception("rate " + Marshal.GetLastWin32Error());
    if (!AssignProcessToJobObject(j, OpenProcess(0x1F0FFF, false, pid))) throw new Exception("assign " + Marshal.GetLastWin32Error());
  }
}
'@
[Slow]::Cap($ProcessId, [uint32][Math]::Max(1, [Math]::Round(10000 / [Environment]::ProcessorCount / $Times)))
"capped"
