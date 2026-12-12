'use strict';
// Blueprint (Kismet) bytecode for cooked UE4.18 packages: a disassembler and a small assembler.
//
// Cooked script differs from the in-memory form the VM runs: object pointers are 4-byte package
// indices on disk but 8 bytes in memory, and FNames are 8 bytes on disk but 12 in memory (the
// script FName layout). Jump targets, EX_Context skip counts and the function's BytecodeBufferSize
// are all in-memory offsets/sizes, so both directions track two offsets.
//
// Function export layout (after its tagged properties, normally just "None"):
//   Next(4) SuperStruct(4) ChildCount(4) Children[](4 each) BytecodeBufferSize(4) SerializedSize(4)
//   script[SerializedSize] FunctionFlags(4) [RepOffset(2) if FUNC_Net] EventGraphFunction(4)
//   EventGraphCallOffset(4)

const OP = {
    LocalVariable: 0x00, InstanceVariable: 0x01, Return: 0x04, Jump: 0x06, JumpIfNot: 0x07,
    Nothing: 0x0B, Let: 0x0F, LetBool: 0x14, EndFunctionParms: 0x16, Self: 0x17, Context: 0x19,
    VirtualFunction: 0x1B, FinalFunction: 0x1C, IntConst: 0x1D, FloatConst: 0x1E, StringConst: 0x1F,
    ObjectConst: 0x20, ByteConst: 0x24, True: 0x27, False: 0x28, NoObject: 0x2A, StructConst: 0x2F,
    EndStructConst: 0x30, StructMemberContext: 0x42, LetObj: 0x5F, CallMath: 0x68, EndOfScript: 0x53,
};

const NAMES = {
    0x00: 'LocalVariable', 0x01: 'InstanceVariable', 0x02: 'DefaultVariable', 0x04: 'Return', 0x06: 'Jump',
    0x07: 'JumpIfNot', 0x09: 'Assert', 0x0B: 'Nothing', 0x0F: 'Let', 0x12: 'ClassContext', 0x13: 'MetaCast',
    0x14: 'LetBool', 0x15: 'EndParmValue', 0x16: 'EndFunctionParms', 0x17: 'Self', 0x18: 'Skip', 0x19: 'Context',
    0x1A: 'Context_FailSilent', 0x1B: 'VirtualFunction', 0x1C: 'FinalFunction', 0x1D: 'IntConst', 0x1E: 'FloatConst',
    0x1F: 'StringConst', 0x20: 'ObjectConst', 0x21: 'NameConst', 0x22: 'RotationConst', 0x23: 'VectorConst',
    0x24: 'ByteConst', 0x25: 'IntZero', 0x26: 'IntOne', 0x27: 'True', 0x28: 'False', 0x29: 'TextConst',
    0x2A: 'NoObject', 0x2B: 'TransformConst', 0x2C: 'IntConstByte', 0x2D: 'NoInterface', 0x2E: 'DynamicCast',
    0x2F: 'StructConst', 0x30: 'EndStructConst', 0x31: 'SetArray', 0x32: 'EndArray', 0x34: 'UnicodeStringConst',
    0x35: 'Int64Const', 0x36: 'UInt64Const', 0x38: 'PrimitiveCast', 0x39: 'SetSet', 0x3A: 'EndSet', 0x3B: 'SetMap',
    0x3C: 'EndMap', 0x3D: 'SetConst', 0x3E: 'EndSetConst', 0x3F: 'MapConst', 0x40: 'EndMapConst',
    0x42: 'StructMemberContext', 0x43: 'LetMulticastDelegate', 0x44: 'LetDelegate', 0x45: 'LocalVirtualFunction',
    0x46: 'LocalFinalFunction', 0x48: 'LocalOutVariable', 0x4A: 'DeprecatedOp4A', 0x4B: 'InstanceDelegate',
    0x4C: 'PushExecutionFlow', 0x4D: 'PopExecutionFlow', 0x4E: 'ComputedJump', 0x4F: 'PopExecutionFlowIfNot',
    0x50: 'Breakpoint', 0x51: 'InterfaceContext', 0x52: 'ObjToInterfaceCast', 0x53: 'EndOfScript',
    0x54: 'CrossInterfaceCast', 0x55: 'InterfaceToObjCast', 0x5A: 'WireTracepoint', 0x5B: 'SkipOffsetConst',
    0x5C: 'AddMulticastDelegate', 0x5D: 'ClearMulticastDelegate', 0x5E: 'Tracepoint', 0x5F: 'LetObj',
    0x60: 'LetWeakObjPtr', 0x61: 'BindDelegate', 0x62: 'RemoveMulticastDelegate', 0x63: 'CallMulticastDelegate',
    0x64: 'LetValueOnPersistentFrame', 0x65: 'ArrayConst', 0x66: 'EndArrayConst', 0x67: 'SoftObjectConst',
    0x68: 'CallMath', 0x69: 'SwitchValue', 0x6A: 'InstrumentationEvent', 0x6B: 'ArrayGetByRef',
};

// ---- function exports ------------------------------------------------------------------------

function parseFunction(data) {
    if (data.readInt32LE(4) !== 0) throw new Error('function export has tagged properties');
    // data[0..8) is the "None" that ends the (empty) tagged property list
    const count = data.readInt32LE(16);
    const children = Array.from({ length: count }, (_, i) => data.readInt32LE(20 + 4 * i));
    const at = 20 + 4 * count;
    const memSize = data.readInt32LE(at), diskSize = data.readInt32LE(at + 4);
    const scriptAt = at + 8;
    const tail = data.subarray(scriptAt + diskSize);
    const flags = tail.readUInt32LE(0);
    if (tail.length !== ((flags & 0x40) ? 14 : 12)) throw new Error(`unexpected function tail (${tail.length} bytes)`);
    return { children, memSize, diskSize, scriptAt, script: data.subarray(scriptAt, scriptAt + diskSize), flags };
}

// Returns a function export's data with its script replaced.
function replaceScript(data, script, memSize) {
    const f = parseFunction(data);
    const head = Buffer.from(data.subarray(0, f.scriptAt));
    head.writeInt32LE(memSize, f.scriptAt - 8);
    head.writeInt32LE(script.length, f.scriptAt - 4);
    return Buffer.concat([head, script, data.subarray(f.scriptAt + f.diskSize)]);
}

// ---- disassembler ----------------------------------------------------------------------------

// ref(index) -> printable name for a package index; name(index, number) -> FName text.
function disassemble(b, { ref = (i) => String(i), name = (i, n) => `#${i}${n ? `_${n - 1}` : ''}` } = {}) {
    let o = 0, mem = 0;
    const u8 = () => { const v = b[o]; o += 1; mem += 1; return v; };
    const u16 = () => { const v = b.readUInt16LE(o); o += 2; mem += 2; return v; };
    const i32 = () => { const v = b.readInt32LE(o); o += 4; mem += 4; return v; };
    const u32 = () => { const v = b.readUInt32LE(o); o += 4; mem += 4; return v; };
    const f32 = () => { const v = b.readFloatLE(o); o += 4; mem += 4; return v; };
    const ptr = () => { const v = b.readInt32LE(o); o += 4; mem += 8; return ref(v); };
    const nm = () => { const i = b.readInt32LE(o), n = b.readInt32LE(o + 4); o += 8; mem += 12; return name(i, n); };
    const parms = () => { const a = []; while (b[o] !== 0x16) a.push(expr()); u8(); return a; };
    const until = (end) => { const a = []; while (b[o] !== end) a.push(expr()); u8(); return a; };
    function expr() {
        const at = o, op = u8(), N = NAMES[op] || `OP_${op.toString(16)}`;
        switch (op) {
        case 0x00: return `L:${ptr()}`;
        case 0x01: return `I:${ptr()}`;
        case 0x02: case 0x48: return `${N}:${ptr()}`;
        case 0x04: return `Return(${expr()})`;
        case 0x06: return `Jump ->${u32()}`;
        case 0x07: { const t = u32(); return `JumpIfNot(${expr()}) ->${t}`; }
        case 0x09: u16(); u8(); return `Assert(${expr()})`;
        case 0x0B: case 0x15: case 0x17: case 0x25: case 0x26: case 0x27: case 0x28: case 0x2A: case 0x2D:
        case 0x4A: case 0x4D: case 0x50: case 0x53: case 0x5A: case 0x5E: return N;
        case 0x0F: { const p = ptr(); return `Let[${p}](${expr()} = ${expr()})`; }
        case 0x12: case 0x19: case 0x1A: { const c = expr(); u32(); const p = ptr(); return `${N}(${c}).${expr()}${p !== ref(0) ? ` {rv ${p}}` : ''}`; }
        case 0x13: case 0x2E: case 0x52: case 0x54: case 0x55: { const c = ptr(); return `${N}<${c}>(${expr()})`; }
        case 0x14: case 0x43: case 0x44: case 0x5F: case 0x60: case 0x5C: case 0x62: case 0x6B: { const a = expr(); return `${N}(${a}, ${expr()})`; }
        case 0x18: u32(); return `Skip(${expr()})`;
        case 0x1B: case 0x45: { const n = nm(); return `${N} ${n}(${parms().join(', ')})`; }
        case 0x1C: case 0x46: case 0x68: case 0x63: { const f = ptr(); return `${N} ${f}(${parms().join(', ')})`; }
        case 0x1D: return `${i32()}`;
        case 0x1E: return `${f32()}f`;
        case 0x1F: { let s = ''; while (b[o] !== 0) { s += String.fromCharCode(b[o]); o++; mem++; } o++; mem++; return JSON.stringify(s); }
        case 0x34: { let s = ''; while (b.readUInt16LE(o) !== 0) { s += String.fromCharCode(b.readUInt16LE(o)); o += 2; mem += 2; } o += 2; mem += 2; return `u${JSON.stringify(s)}`; }
        case 0x20: return `Obj(${ptr()})`;
        case 0x21: return `Name(${nm()})`;
        case 0x22: case 0x23: return `${N}(${[f32(), f32(), f32()]})`;
        case 0x24: case 0x2C: return `${u8()}b`;
        case 0x29: {
            const t = u8();
            if (t === 0) return 'Text()';
            if (t === 1) return `LocText(${expr()},${expr()},${expr()})`;
            if (t === 2 || t === 3) return `Text(${expr()})`;
            if (t === 4) { ptr(); return `StringTableText(${expr()},${expr()})`; }
            throw new Error(`unknown text literal type ${t}`);
        }
        case 0x2B: for (let i = 0; i < 10; i++) f32(); return 'Transform';
        case 0x2F: { const s = ptr(); const size = i32(); return `Struct<${s}:${size}>(${until(0x30)})`; }
        case 0x31: { const t = expr(); return `SetArray(${t},[${until(0x32)}])`; }
        case 0x35: case 0x36: o += 8; mem += 8; return N;
        case 0x38: { const t = u8(); return `PrimitiveCast${t}(${expr()})`; }
        case 0x39: case 0x3B: { const t = expr(); i32(); return `${N}(${t},[${until(op === 0x39 ? 0x3A : 0x3C)}])`; }
        case 0x3D: case 0x65: ptr(); i32(); return `${N}([${until(op === 0x3D ? 0x3E : 0x66)}])`;
        case 0x3F: ptr(); ptr(); i32(); return `MapConst([${until(0x40)}])`;
        case 0x42: { const p = ptr(); return `${expr()}.${p}`; }
        case 0x4B: return `InstanceDelegate(${nm()})`;
        case 0x4C: return `PushExecutionFlow ->${u32()}`;
        case 0x4E: return `ComputedJump(${expr()})`;
        case 0x4F: return `PopExecutionFlowIfNot(${expr()})`;
        case 0x51: return `InterfaceContext(${expr()})`;
        case 0x5B: return `SkipOffsetConst(${u32()})`;
        case 0x5D: return `ClearMulticastDelegate(${expr()})`;
        case 0x61: { const n = nm(); return `BindDelegate(${n},${expr()},${expr()})`; }
        case 0x64: { const p = ptr(); return `LetValueOnPersistentFrame[${p}](${expr()})`; }
        case 0x67: return `SoftObjectConst(${expr()})`;
        case 0x69: {
            const n = u16(); u32(); const idx = expr(); const cs = [];
            for (let i = 0; i < n; i++) { const c = expr(); u32(); cs.push(`${c}:${expr()}`); }
            return `Switch(${idx}){${cs.join(',')};default:${expr()}}`;
        }
        case 0x6A: { const t = u8(); if (t === 4) nm(); return `InstrumentationEvent${t}`; }
        default: throw new Error(`unknown opcode 0x${op.toString(16)} at script byte ${at}`);
        }
    }
    const out = [];
    while (o < b.length) { const at = o, memAt = mem; out.push({ at, mem: memAt, text: expr() }); }
    return { statements: out, memSize: mem };
}

// ---- assembler -------------------------------------------------------------------------------
// Expressions are nested arrays of parts; assemble() flattens them. Parts:
//   number          one opcode/raw byte
//   {ptr: index}    object reference (4 bytes on disk, 8 in memory)
//   {name: [i, n]}  FName (8 on disk, 12 in memory)
//   {u8|u32|i32|f32: v}
//   {skip: expr}    EX_Context skip: the in-memory size of expr (written before expr)
//   {to: label}     a jump target (in-memory offset of the label)
//   {label: name}   marks a position

const A = {
    local: (p) => [OP.LocalVariable, { ptr: p }],
    instance: (p) => [OP.InstanceVariable, { ptr: p }],
    nothing: () => [OP.Nothing],
    self: () => [OP.Self],
    noObject: () => [OP.NoObject],
    int: (v) => [OP.IntConst, { i32: v }],
    float: (v) => [OP.FloatConst, { f32: v }],
    byte: (v) => [OP.ByteConst, { u8: v }],
    object: (p) => [OP.ObjectConst, { ptr: p }],
    struct: (s, size, ...members) => [OP.StructConst, { ptr: s }, { i32: size }, ...members, OP.EndStructConst],
    member: (p, structExpr) => [OP.StructMemberContext, { ptr: p }, structExpr],
    let: (p, lhs, rhs) => [OP.Let, { ptr: p }, lhs, rhs],
    letObj: (lhs, rhs) => [OP.LetObj, lhs, rhs],
    context: (obj, call, rv = 0) => [OP.Context, obj, { skip: call }, { ptr: rv }, call],
    final: (f, ...args) => [OP.FinalFunction, { ptr: f }, ...args, OP.EndFunctionParms],
    virtual: (nameRef, ...args) => [OP.VirtualFunction, { name: nameRef }, ...args, OP.EndFunctionParms],
    jump: (label) => [OP.Jump, { to: label }],
    jumpIfNot: (label, cond) => [OP.JumpIfNot, { to: label }, cond],
    ret: (e) => [OP.Return, e],
    end: () => [OP.EndOfScript],
    label: (name) => ({ label: name }),
};

function partSizes(p) {
    if (typeof p === 'number') return [1, 1];
    if (p.ptr !== undefined) return [4, 8];
    if (p.name) return [8, 12];
    if (p.u8 !== undefined) return [1, 1];
    if (p.u32 !== undefined || p.i32 !== undefined || p.f32 !== undefined || p.skip || p.to !== undefined) return [4, 4];
    if (p.label) return [0, 0];
    throw new Error(`bad part ${JSON.stringify(p)}`);
}

function memSizeOf(e) {
    if (Array.isArray(e)) return e.reduce((n, x) => n + memSizeOf(x), 0);
    return partSizes(e)[1];
}

function assemble(program) {
    const parts = [];
    (function flat(e) { if (Array.isArray(e)) e.forEach(flat); else parts.push(e); })(program);
    // Labels first: their in-memory offsets.
    const labels = {};
    let mem = 0;
    for (const p of parts) { if (p.label) { if (p.label in labels) throw new Error(`duplicate label ${p.label}`); labels[p.label] = mem; } mem += partSizes(p)[1]; }
    const out = [];
    for (const p of parts) {
        if (typeof p === 'number') { out.push(Buffer.from([p])); continue; }
        if (p.label) continue;
        const b = Buffer.alloc(partSizes(p)[0]);
        if (p.ptr !== undefined) b.writeInt32LE(p.ptr, 0);
        else if (p.name) { b.writeInt32LE(p.name[0], 0); b.writeInt32LE(p.name[1] || 0, 4); }
        else if (p.u8 !== undefined) b.writeUInt8(p.u8, 0);
        else if (p.i32 !== undefined) b.writeInt32LE(p.i32, 0);
        else if (p.u32 !== undefined) b.writeUInt32LE(p.u32, 0);
        else if (p.f32 !== undefined) b.writeFloatLE(p.f32, 0);
        else if (p.skip) b.writeUInt32LE(memSizeOf(p.skip), 0);
        else if (p.to !== undefined) { if (!(p.to in labels)) throw new Error(`unknown label ${p.to}`); b.writeUInt32LE(labels[p.to], 0); }
        out.push(b);
    }
    return { script: Buffer.concat(out), memSize: mem, labels };
}

module.exports = { OP, NAMES, parseFunction, replaceScript, disassemble, assemble, A, memSizeOf };
