# The process table of macOS as `/bin/ps -axo pid=,ppid=,pgid=,lstart=` prints it, for a test inside a sandbox, which
# refuses that program (support/process-table.ts). It asks the kernel for each pid: a process of another sandbox is left out.
use strict;
use warnings;
use POSIX qw(strftime);

my ($PROC_INFO, $PID_INFO, $BSD_INFO, $SIZE) = (336, 2, 3, 136);
for my $pid (1 .. 99_999) {
  my $info = "\0" x $SIZE;
  next unless syscall($PROC_INFO, $PID_INFO, $pid, $BSD_INFO, 0, $info, $SIZE) == $SIZE;
  my ($parent, $group, $start) = (unpack("x16 L", $info), unpack("x100 L", $info), unpack("x120 Q", $info));
  printf "%5d %5d %5d %s\n", $pid, $parent, $group, strftime("%a %b %e %H:%M:%S %Y", localtime($start));
}
