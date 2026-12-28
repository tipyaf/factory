# One process of macOS as `/bin/ps -o pgid=,command= -p <pid>` prints it, for a test inside a sandbox, which refuses that
# program (support/process-table.ts). No line and exit 1 when there is no such process, as `ps` does.
use strict;
use warnings;

my ($PROC_INFO, $PID_INFO, $BSD_INFO, $SIZE) = (336, 2, 3, 136);
my ($SYSCTL, $KERN, $ARGUMENTS, $ROOM) = (202, 1, 49, 1_048_576);
my $pid = $ARGV[0] + 0;
my $info = "\0" x $SIZE;
exit 1 unless syscall($PROC_INFO, $PID_INFO, $pid, $BSD_INFO, 0, $info, $SIZE) == $SIZE;
my ($name, $text, $length) = (pack("iii", $KERN, $ARGUMENTS, $pid), "\0" x $ROOM, pack("Q", $ROOM));
exit 1 unless syscall($SYSCTL, $name, 3, $text, $length, 0, 0) == 0;
# The number of arguments, the path of the program, then the arguments.
my $count = unpack("i", $text);
my ($path, @arguments) = split /\0+/, substr($text, 4, unpack("Q", $length) - 4);
printf "%5d %s\n", unpack("x100 L", $info), join(" ", @arguments[0 .. $count - 1]);
