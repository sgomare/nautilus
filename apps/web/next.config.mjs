/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export → deployable to Firebase Hosting (Spark-compatible).
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  transpilePackages: ['@nautilus/shared'],
};

export default nextConfig;