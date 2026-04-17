const HomePage = () => {
  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-slate-50 px-6 py-12 text-center">
      <p className="max-w-sm text-sm text-slate-500">
        Pilih salah satu kontak di sidebar untuk membuka percakapan. URL akan berbentuk{" "}
        <code className="rounded bg-slate-200/80 px-1.5 py-0.5 text-xs">/chat/&lt;id-pengguna&gt;</code>
        .
      </p>
      <p className="mt-3 max-w-sm text-xs text-slate-400">
        Di ponsel gunakan tombol Kontak. Tekan Esc untuk keluar dari room chat.
      </p>
    </div>
  );
};

export default HomePage;
