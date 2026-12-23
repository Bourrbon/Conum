#pragma once

// The freestanding wasm32 target provides arithmetic, sqrt, abs and rounding.
// Transcendental functions share the browser's Math implementation.
namespace conum::math {
[[clang::import_module("math"), clang::import_name("sin")]]   double sin(double) noexcept;
[[clang::import_module("math"), clang::import_name("cos")]]   double cos(double) noexcept;
[[clang::import_module("math"), clang::import_name("tan")]]   double tan(double) noexcept;
[[clang::import_module("math"), clang::import_name("log")]]   double log(double) noexcept;
[[clang::import_module("math"), clang::import_name("log10")]] double log10(double) noexcept;
[[clang::import_module("math"), clang::import_name("log2")]]  double log2(double) noexcept;
[[clang::import_module("math"), clang::import_name("exp")]]   double exp(double) noexcept;
[[clang::import_module("math"), clang::import_name("asin")]]  double asin(double) noexcept;
[[clang::import_module("math"), clang::import_name("acos")]]  double acos(double) noexcept;
[[clang::import_module("math"), clang::import_name("atan")]]  double atan(double) noexcept;
[[clang::import_module("math"), clang::import_name("sinh")]]  double sinh(double) noexcept;
[[clang::import_module("math"), clang::import_name("cosh")]]  double cosh(double) noexcept;
[[clang::import_module("math"), clang::import_name("tanh")]]  double tanh(double) noexcept;
[[clang::import_module("math"), clang::import_name("asinh")]] double asinh(double) noexcept;
[[clang::import_module("math"), clang::import_name("acosh")]] double acosh(double) noexcept;
[[clang::import_module("math"), clang::import_name("atanh")]] double atanh(double) noexcept;
[[clang::import_module("math"), clang::import_name("pow")]]   double pow(double, double) noexcept;
[[clang::import_module("math"), clang::import_name("atan2")]] double atan2(double, double) noexcept;
}
