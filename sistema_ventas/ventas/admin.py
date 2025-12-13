from django.contrib import admin
from .models import Producto

# Esto habilita la tabla en tu panel
@admin.register(Producto)
class ProductoAdmin(admin.ModelAdmin):
    list_display = ('nombre', 'precio', 'stock', 'creado_en') # Lo que verás en la lista
    search_fields = ('nombre',) # Para buscar productos rápido