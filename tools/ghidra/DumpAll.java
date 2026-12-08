import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.address.*;
import java.io.*;

public class DumpAll extends GhidraScript {
  public void run() throws Exception {
    String out = getScriptArgs()[0];
    for (int a = 0; a <= 0x6b; a += 8) {
      Address ad = toAddr(a);
      disassemble(ad);
      if (getFunctionAt(ad) == null) createFunction(ad, "vec_" + Integer.toHexString(a));
    }
    for (int a = 3; a <= 0x6b; a += 8) { Address ad = toAddr(a); disassemble(ad); if (getFunctionAt(ad)==null) createFunction(ad, "vec_"+Integer.toHexString(a)); }
    analyzeAll(currentProgram);
    try (PrintWriter w = new PrintWriter(new FileWriter(out + "/listing.txt"))) {
      for (Instruction i : currentProgram.getListing().getInstructions(true))
        w.println(i.getAddress() + "  " + i.toString());
    }
    ghidra.app.decompiler.DecompInterface di = new ghidra.app.decompiler.DecompInterface();
    di.openProgram(currentProgram);
    try (PrintWriter w = new PrintWriter(new FileWriter(out + "/decomp.c"))) {
      for (Function f : currentProgram.getFunctionManager().getFunctions(true)) {
        var r = di.decompileFunction(f, 60, monitor);
        w.println("// ==== " + f.getName() + " @ " + f.getEntryPoint());
        if (r.getDecompiledFunction() != null) w.println(r.getDecompiledFunction().getC());
      }
    }
    println("funcs=" + currentProgram.getFunctionManager().getFunctionCount());
  }
}
