;; Linear projection. Memory contains input tokens, the row-major
;; weight matrix, then output tokens pre-filled with zeros. Each output row
;; has a multiple of 16 floats. The host checks these limits before entry.
(module
  (memory (export "memory") 64 64)
  (func (export "run") (param $weights i32) (param $out i32)
        (param $inStride i32) (param $outStride i32)
    (local $src i32) (local $end i32) (local $row i32)
    (local $p i32) (local $w i32) (local $limit i32)
    (local $value f32) (local $v v128)
    (loop $pixel
      (local.set $end (i32.add (local.get $src) (local.get $inStride)))
      (local.set $row (local.get $weights))
      (local.set $limit (i32.add (local.get $out) (local.get $outStride)))
      (loop $channel
        (local.set $value (f32.load (local.get $src)))
        (if (f32.ne (local.get $value) (f32.const 0))
          (then
            (local.set $v (f32x4.splat (local.get $value)))
            (local.set $p (local.get $out))
            (local.set $w (local.get $row))
            (loop $block
              (v128.store (local.get $p) (f32x4.add (v128.load (local.get $p))
                (f32x4.mul (local.get $v) (v128.load (local.get $w)))))
              (v128.store offset=16 (local.get $p) (f32x4.add (v128.load offset=16 (local.get $p))
                (f32x4.mul (local.get $v) (v128.load offset=16 (local.get $w)))))
              (v128.store offset=32 (local.get $p) (f32x4.add (v128.load offset=32 (local.get $p))
                (f32x4.mul (local.get $v) (v128.load offset=32 (local.get $w)))))
              (v128.store offset=48 (local.get $p) (f32x4.add (v128.load offset=48 (local.get $p))
                (f32x4.mul (local.get $v) (v128.load offset=48 (local.get $w)))))
              (local.set $w (i32.add (local.get $w) (i32.const 64)))
              (local.set $p (i32.add (local.get $p) (i32.const 64)))
              (br_if $block (i32.lt_u (local.get $p) (local.get $limit))))))
        (local.set $row (i32.add (local.get $row) (local.get $outStride)))
        (local.set $src (i32.add (local.get $src) (i32.const 4)))
        (br_if $channel (i32.lt_u (local.get $src) (local.get $end))))
      (local.set $out (local.get $limit))
      (br_if $pixel (i32.lt_u (local.get $src) (local.get $weights))))))
