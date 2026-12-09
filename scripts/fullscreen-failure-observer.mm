#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <cstring>
#include <node_api.h>

// Test process only. Forward the original delegate method on every path, including
// unrelated windows. Record only the armed window's first callback and duplicates.
static __weak NSWindow *watched;
static IMP original;
static Class delegateType;
static bool armed, removed, orderedFailure;
static unsigned failures, beginnings;
static double elapsed;
static NSTimeInterval start;
static id notification;

static void failed(id delegate, SEL selector, NSWindow *window) {
    if (armed && window == watched) {
        if (!failures) {
            elapsed = (NSProcessInfo.processInfo.systemUptime - start) * 1000;
            orderedFailure = beginnings == 1;
        }
        failures++;
    }
    ((void (*)(id, SEL, NSWindow *))original)(delegate, selector, window);
}

static napi_value install(napi_env env, napi_callback_info info) {
    napi_value arg, result;
    size_t argc = 1, length = 0;
    void *bytes = nullptr, *handle = nullptr;
    napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr);
    if (argc != 1 || napi_get_buffer_info(env,arg,&bytes,&length) != napi_ok ||
        length != sizeof(handle) || original) {
        napi_throw_error(env,nullptr,"Invalid fullscreen observation handle");
        return nullptr;
    }
    std::memcpy(&handle,bytes,sizeof(handle));
    watched = ((__bridge NSView *)handle).window;
    Class type = object_getClass(watched.delegate);
    delegateType = type;
    SEL selector = @selector(windowDidFailToEnterFullScreen:);
    Method method = type ? class_getInstanceMethod(type,selector) : nullptr;
    if (method) {
        original = method_getImplementation(method);
        if (!class_addMethod(type,selector,(IMP)failed,method_getTypeEncoding(method)))
            method_setImplementation(method,(IMP)failed);
        notification = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowWillEnterFullScreenNotification
            object:watched queue:nil usingBlock:^(NSNotification *note) { if (armed) beginnings++; }];
    }
    napi_get_boolean(env,method != nullptr,&result);
    return result;
}
static napi_value arm(napi_env env,napi_callback_info info) {
    armed = true;
    start = NSProcessInfo.processInfo.systemUptime;
    return nullptr;
}
static napi_value snapshot(napi_env env,napi_callback_info info) {
    napi_value out, value;
    napi_create_object(env,&out);
    napi_create_uint32(env,failures,&value); napi_set_named_property(env,out,"failures",value);
    napi_create_uint32(env,beginnings,&value); napi_set_named_property(env,out,"beginnings",value);
    napi_get_boolean(env,watched && (watched.styleMask & NSWindowStyleMaskFullScreen),&value); napi_set_named_property(env,out,"fullscreen",value);
    napi_get_boolean(env,orderedFailure,&value); napi_set_named_property(env,out,"orderedFailure",value);
    napi_get_boolean(env,removed,&value); napi_set_named_property(env,out,"removed",value);
    napi_create_double(env,elapsed,&value); napi_set_named_property(env,out,"failureMs",value);
    return out;
}
static napi_value stop(napi_env env,napi_callback_info info) {
    armed = false;
    if (notification) [NSNotificationCenter.defaultCenter removeObserver:notification];
    notification = nil;
    Method method = delegateType ? class_getInstanceMethod(delegateType,@selector(windowDidFailToEnterFullScreen:)) : nullptr;
    if (method && method_getImplementation(method) == (IMP)failed)
        method_setImplementation(method,original);
    removed = method && method_getImplementation(method) == original && !notification;
    watched = nil;
    return nullptr;
}
NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        {"install",nullptr,install}, {"arm",nullptr,arm}, {"snapshot",nullptr,snapshot}, {"stop",nullptr,stop}
    };
    napi_define_properties(env,exports,4,methods);
    return exports;
}
