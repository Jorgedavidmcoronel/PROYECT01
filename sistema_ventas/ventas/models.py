from django.db import models

class Producto(models.Model):
    nombre = models.CharField(max_length=100)
    precio = models.DecimalField(max_digits=10, decimal_places=0) # Guaraníes
    stock = models.IntegerField(default=0)
    creado_en = models.DateTimeField(auto_now_add=True) # Para saber cuándo se creó

    def __str__(self):
        return f"{self.nombre} - Gs. {self.precio}"