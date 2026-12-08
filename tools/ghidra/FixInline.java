import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.address.*;
import ghidra.program.model.symbol.*;
import java.io.*;
import java.util.*;

public class FixInline extends GhidraScript {
  public void run() throws Exception {
    String out = getScriptArgs()[0];
    // find every LCALL 0x3a5b by raw bytes (12 5b 3a would be LCALL 0x3a5b => 0x12 0x3a 0x5b)
    byte[] mem = new byte[0x7000];
    currentProgram.getMemory().getBytes(toAddr(0), mem);
    List<Integer> sites = new ArrayList<>();
    for (int i = 0; i < 0x6000 - 3; i++)
      if ((mem[i] & 0xff) == 0x12 && (mem[i+1] & 0xff) == 0x3a && (mem[i+2] & 0xff) == 0x5b) sites.add(i);
    println("sites=" + sites.size());
    for (int a : sites) {
      Address ad = toAddr(a);
      Instruction ins = getInstructionAt(ad);
      // clear 4 inline bytes + whatever was disassembled from them
      clearListing(toAddr(a + 3), toAddr(a + 6));
      for (int k = 0; k < 4; k++) createByte(toAddr(a + 3 + k));
      disassemble(toAddr(a + 7));
    }
    try (PrintWriter w = new PrintWriter(new FileWriter(out + "/inline_sites.txt"))) {
      for (int a : sites) {
        w.printf("%04x: LCALL 3a5b  inline=%02x %02x %02x %02x%n", a, mem[a+3]&0xff, mem[a+4]&0xff, mem[a+5]&0xff, mem[a+6]&0xff);
      }
    }
    try (PrintWriter w = new PrintWriter(new FileWriter(out + "/listing2.txt"))) {
      for (Instruction i : currentProgram.getListing().getInstructions(true))
        w.println(i.getAddress() + "  " + i.toString());
    }
  }
}
